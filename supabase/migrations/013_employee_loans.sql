-- Empréstimo de funcionário por horário (botão "Emprestar"), reabertura automática do dia da
-- equipe que recebe, e lista de dias anteriores em aberto.

CREATE TABLE IF NOT EXISTS employee_loans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date date NOT NULL DEFAULT app_today(),
  start_time time NOT NULL,
  end_time time NOT NULL,
  from_team_id uuid REFERENCES teams(id),
  to_team_id uuid NOT NULL REFERENCES teams(id),
  created_by uuid REFERENCES profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS idx_loans_to ON employee_loans(to_team_id, work_date);
CREATE INDEX IF NOT EXISTS idx_loans_from ON employee_loans(from_team_id, work_date);
CREATE INDEX IF NOT EXISTS idx_loans_emp ON employee_loans(employee_id, work_date);

ALTER TABLE team_days ADD COLUMN IF NOT EXISTS reopened_reason text;

ALTER TABLE employee_loans ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON employee_loans TO authenticated;
CREATE POLICY loans_all ON employee_loans FOR ALL
  USING (my_role() IN ('director', 'manager', 'leader'))
  WITH CHECK (my_role() IN ('director', 'manager', 'leader'));
-- mesma trava de dia fechado dos demais lançamentos (vale para a equipe de quem empresta)
CREATE POLICY employee_loans_lock_ins ON employee_loans AS RESTRICTIVE FOR INSERT WITH CHECK (NOT day_locked(work_date));
CREATE POLICY employee_loans_lock_upd ON employee_loans AS RESTRICTIVE FOR UPDATE USING (NOT day_locked(work_date)) WITH CHECK (NOT day_locked(work_date));
CREATE POLICY employee_loans_lock_del ON employee_loans AS RESTRICTIVE FOR DELETE USING (NOT day_locked(work_date));

-- Valida e carimba a equipe de origem (a do funcionário NAQUELE dia)
CREATE OR REPLACE FUNCTION loans_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.from_team_id := employee_team_on(NEW.employee_id, NEW.work_date);
  IF NEW.created_by IS NULL THEN
    NEW.created_by := (SELECT id FROM profiles WHERE user_id = auth.uid() LIMIT 1);
  END IF;
  IF NEW.from_team_id IS NOT DISTINCT FROM NEW.to_team_id THEN
    RAISE EXCEPTION 'O funcionário já é desta equipe.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM employee_loans l
              WHERE l.employee_id = NEW.employee_id AND l.work_date = NEW.work_date AND l.id <> NEW.id
                AND l.start_time < NEW.end_time AND l.end_time > NEW.start_time) THEN
    RAISE EXCEPTION 'Este funcionário já está emprestado nesse horário.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- Emprestar reabre o dia da equipe que recebe (se estava fechado), com o motivo registrado
CREATE OR REPLACE FUNCTION loans_after_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE team_days SET closed_at = NULL, closed_by = NULL,
         reopened_reason = format('Dia reaberto: %s emprestou %s (%s–%s)',
           COALESCE((SELECT name FROM teams WHERE id = NEW.from_team_id), 'outra equipe'),
           (SELECT name FROM employees WHERE id = NEW.employee_id),
           to_char(NEW.start_time, 'HH24:MI'), to_char(NEW.end_time, 'HH24:MI'))
   WHERE team_id = NEW.to_team_id AND work_date = NEW.work_date AND closed_at IS NOT NULL;
  RETURN NEW;
END $$;

-- Desfazer: líder não desfaz se a equipe que recebeu já lançou horas nesse horário
CREATE OR REPLACE FUNCTION loans_before_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF my_role() = 'leader' AND EXISTS (
       SELECT 1 FROM apontamentos a
        WHERE a.employee_id = OLD.employee_id AND a.work_date = OLD.work_date
          AND a.leader_team_id = OLD.to_team_id
          AND a.start_time < OLD.end_time AND a.end_time > OLD.start_time) THEN
    RAISE EXCEPTION 'A equipe que recebeu já lançou horas nesse horário. Peça a um gerente para desfazer.' USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS trg_loans_before_write ON employee_loans;
CREATE TRIGGER trg_loans_before_write BEFORE INSERT OR UPDATE ON employee_loans
  FOR EACH ROW EXECUTE FUNCTION loans_before_write();
DROP TRIGGER IF EXISTS trg_loans_after_insert ON employee_loans;
CREATE TRIGGER trg_loans_after_insert AFTER INSERT ON employee_loans
  FOR EACH ROW EXECUTE FUNCTION loans_after_insert();
DROP TRIGGER IF EXISTS trg_loans_before_delete ON employee_loans;
CREATE TRIGGER trg_loans_before_delete BEFORE DELETE ON employee_loans
  FOR EACH ROW EXECUTE FUNCTION loans_before_delete();

-- Dias anteriores (últimos 14) com movimento e ainda não fechados
CREATE OR REPLACE FUNCTION team_open_days(p_team uuid) RETURNS TABLE (work_date date)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH d AS (
    SELECT a.work_date FROM apontamentos a WHERE a.team_id = p_team OR a.leader_team_id = p_team
    UNION SELECT b.work_date FROM absences b WHERE b.team_id = p_team
    UNION SELECT i.work_date FROM idle_blocks i WHERE i.team_id = p_team
    UNION SELECT l.work_date FROM employee_loans l WHERE l.to_team_id = p_team OR l.from_team_id = p_team
    UNION SELECT t.work_date FROM team_days t WHERE t.team_id = p_team AND t.closed_at IS NULL AND NOT t.no_work AND t.reopened_reason IS NOT NULL
  )
  SELECT DISTINCT d.work_date FROM d
   WHERE d.work_date < app_today() AND d.work_date >= app_today() - 14
     AND NOT EXISTS (SELECT 1 FROM team_days t WHERE t.team_id = p_team AND t.work_date = d.work_date
                      AND (t.closed_at IS NOT NULL OR t.no_work))
   ORDER BY 1;
$$;
GRANT EXECUTE ON FUNCTION team_open_days(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION team_roster(p_team uuid, p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v_me uuid; v_ids uuid[]; v_result jsonb;
BEGIN
  SELECT id INTO v_me FROM profiles WHERE user_id = auth.uid() LIMIT 1;

  SELECT array_agg(DISTINCT s.id) INTO v_ids FROM (
    SELECT h.employee_id AS id FROM employee_team_history h
     WHERE h.team_id = p_team AND h.during @> p_date
    UNION
    SELECT a.employee_id FROM apontamentos a
     WHERE a.work_date = p_date AND (a.team_id = p_team OR a.leader_team_id = p_team OR a.leader_id = v_me)
    UNION
    SELECT l.employee_id FROM employee_loans l
     WHERE l.work_date = p_date AND l.to_team_id = p_team
  ) s;
  v_ids := COALESCE(v_ids, ARRAY[]::uuid[]);

  SELECT jsonb_build_object(
    'team', (SELECT to_jsonb(t) FROM teams t WHERE t.id = p_team),
    'team_day', (SELECT to_jsonb(d) FROM team_days d WHERE d.team_id = p_team AND d.work_date = p_date),
    'employees', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', e.id, 'name', e.name, 'registration', e.registration, 'active', e.active,
        'is_member', (et.team_id = p_team),
        'team_id', et.team_id, 'team_name', tm.name,
        'schedule', (SELECT to_jsonb(sc) FROM schedule_for(e.id, COALESCE(et.team_id, p_team), p_date) sc)
      ) ORDER BY e.name)
      FROM employees e
      CROSS JOIN LATERAL (SELECT employee_team_on(e.id, p_date) AS team_id) et
      LEFT JOIN teams tm ON tm.id = et.team_id
      WHERE e.id = ANY (v_ids)
    ), '[]'::jsonb),
    'apontamentos', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) || jsonb_build_object(
        'activity', jsonb_build_object('id', ac.id, 'name', ac.name),
        'project', jsonb_build_object('id', pr.id, 'name', pr.name),
        'leader', jsonb_build_object('id', lp.id, 'name', lp.name),
        'field_values', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('value', fv.value,
                 'field', jsonb_build_object('name', f.name, 'unit', f.unit, 'field_type', f.field_type)))
          FROM apontamento_field_values fv JOIN activity_fields f ON f.id = fv.field_id
          WHERE fv.apontamento_id = a.id), '[]'::jsonb)
      ) ORDER BY a.start_time)
      FROM apontamentos a
      LEFT JOIN activities ac ON ac.id = a.activity_id
      LEFT JOIN projects pr ON pr.id = a.project_id
      LEFT JOIN profiles lp ON lp.id = a.leader_id
      WHERE a.work_date = p_date AND (a.team_id = p_team OR a.leader_team_id = p_team OR a.leader_id = v_me)
    ), '[]'::jsonb),
    'absences', COALESCE((SELECT jsonb_agg(to_jsonb(b)) FROM absences b
                           WHERE b.work_date = p_date AND b.employee_id = ANY (v_ids)), '[]'::jsonb),
    'idle', COALESCE((SELECT jsonb_agg(to_jsonb(i)) FROM idle_blocks i
                       WHERE i.work_date = p_date AND i.employee_id = ANY (v_ids)), '[]'::jsonb),
    'loans', COALESCE((SELECT jsonb_agg(to_jsonb(l)) FROM employee_loans l
                        WHERE l.work_date = p_date AND (l.to_team_id = p_team OR l.from_team_id = p_team)), '[]'::jsonb),
    'teams', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY t.name) FROM teams t), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END $$;
GRANT EXECUTE ON FUNCTION team_roster(uuid, date) TO authenticated;
