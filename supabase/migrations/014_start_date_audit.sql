-- Data de início obrigatória do funcionário, registro de quem alterou (audit_log) e equipe nos lançamentos do gerente.

ALTER TABLE employees ADD COLUMN IF NOT EXISTS start_date date;
UPDATE employees SET start_date = DATE '2026-11-01' WHERE start_date IS NULL;
ALTER TABLE employees ALTER COLUMN start_date SET NOT NULL;
UPDATE employee_team_history SET during = daterange(DATE '2026-11-01', upper(during)) WHERE lower_inf(during);

CREATE OR REPLACE FUNCTION apply_membership(p_employee uuid, p_new_team uuid, p_eff date, p_who uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_first boolean;
  v_eff date := p_eff;
  v_cur_team uuid;
  v_lc date;
  v_team uuid;
BEGIN
  SELECT NOT EXISTS (SELECT 1 FROM employee_team_history WHERE employee_id = p_employee) INTO v_first;
  SELECT team_id INTO v_cur_team FROM employee_team_history
   WHERE employee_id = p_employee AND upper_inf(during) LIMIT 1;

  IF v_cur_team IS NOT DISTINCT FROM p_new_team THEN
    RETURN;
  END IF;

  IF v_eff IS NULL THEN
    IF v_first AND p_new_team IS NOT NULL THEN
      -- primeira atribuição: vale desde a DATA DE INÍCIO do funcionário
      v_eff := (SELECT start_date FROM employees WHERE id = p_employee);
    ELSE
      v_eff := app_today();
    END IF;
  END IF;

  -- só recusa data futura escolhida por uma pessoa; a data calculada (primeira atribuição
  -- depois de um dia fechado = dia seguinte) pode ser amanhã: o funcionário começa amanhã.
  IF p_eff IS NOT NULL AND v_eff > app_today() THEN
    RAISE EXCEPTION 'A data da mudança não pode ser futura.' USING ERRCODE = 'P0001';
  END IF;

  -- não reescreve dias fechados de nenhuma equipe envolvida
  FOR v_team IN
    SELECT DISTINCT s.t FROM (
      SELECT h.team_id AS t FROM employee_team_history h
       WHERE h.employee_id = p_employee
         AND (v_eff IS NULL OR upper(h.during) IS NULL OR upper(h.during) > v_eff)
      UNION
      SELECT p_new_team WHERE p_new_team IS NOT NULL
    ) s
  LOOP
    v_lc := team_last_closed(v_team);
    IF v_lc IS NOT NULL AND (v_eff IS NULL OR v_eff <= v_lc) THEN
      RAISE EXCEPTION 'Não é possível mudar a partir de %: o dia % da equipe "%" já está fechado. Reabra o dia ou escolha uma data posterior.',
        COALESCE(to_char(v_eff, 'DD/MM/YYYY'), 'sempre'), to_char(v_lc, 'DD/MM/YYYY'),
        (SELECT name FROM teams WHERE id = v_team)
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  -- reescreve a partir de v_eff (o que veio antes fica intacto)
  IF v_eff IS NULL THEN
    DELETE FROM employee_team_history WHERE employee_id = p_employee;
  ELSE
    DELETE FROM employee_team_history
     WHERE employee_id = p_employee AND lower(during) IS NOT NULL AND lower(during) >= v_eff;
    UPDATE employee_team_history SET during = daterange(lower(during), v_eff)
     WHERE employee_id = p_employee AND (upper(during) IS NULL OR upper(during) > v_eff);
  END IF;

  IF p_new_team IS NOT NULL THEN
    INSERT INTO employee_team_history (employee_id, team_id, during, created_by)
    VALUES (p_employee, p_new_team, daterange(v_eff, NULL), p_who);
  END IF;

  -- reajusta a equipe carimbada nos lançamentos afetados (todos em dias ainda abertos)
  UPDATE apontamentos SET team_id = employee_team_on(employee_id, work_date)
   WHERE employee_id = p_employee AND (v_eff IS NULL OR work_date >= v_eff);
  UPDATE absences SET team_id = employee_team_on(employee_id, work_date)
   WHERE employee_id = p_employee AND (v_eff IS NULL OR work_date >= v_eff);
  UPDATE idle_blocks SET team_id = employee_team_on(employee_id, work_date)
   WHERE employee_id = p_employee AND (v_eff IS NULL OR work_date >= v_eff);
END $$;

CREATE OR REPLACE FUNCTION stamp_record_team() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.team_id := employee_team_on(NEW.employee_id, NEW.work_date);
  IF TG_TABLE_NAME = 'apontamentos' AND TG_OP = 'INSERT' THEN
    -- líder: a equipe dele; gerente/diretor lançando: a equipe do funcionário naquele dia
    NEW.leader_team_id := CASE
      WHEN (SELECT role FROM profiles WHERE id = NEW.leader_id) = 'leader'
        THEN (SELECT team_id FROM profiles WHERE id = NEW.leader_id)
      ELSE NEW.team_id END;
  END IF;
  RETURN NEW;
END $$;

-- Registro de alterações (sem telas por enquanto): quem, quando, antes e depois.
CREATE TABLE IF NOT EXISTS audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name text NOT NULL,
  record_id text,
  action text NOT NULL,
  changed_by_user uuid,
  changed_by_profile uuid,
  changed_at timestamptz NOT NULL DEFAULT now(),
  old_data jsonb,
  new_data jsonb
);
CREATE INDEX IF NOT EXISTS idx_audit_table_record ON audit_log(table_name, record_id);
CREATE INDEX IF NOT EXISTS idx_audit_when ON audit_log(changed_at);
CREATE INDEX IF NOT EXISTS idx_audit_who ON audit_log(changed_by_profile);
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON audit_log TO authenticated;
CREATE POLICY audit_log_select ON audit_log FOR SELECT USING (my_role() IN ('director', 'manager'));

CREATE OR REPLACE FUNCTION audit_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o jsonb; n jsonb; rid text;
BEGIN
  IF TG_OP <> 'INSERT' THEN o := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN n := to_jsonb(NEW); END IF;
  IF TG_OP = 'UPDATE' AND o = n THEN RETURN NEW; END IF;
  rid := COALESCE(n->>'id', o->>'id',
                  COALESCE(n->>'team_id', o->>'team_id') || ':' || COALESCE(n->>'work_date', o->>'work_date'));
  INSERT INTO audit_log(table_name, record_id, action, changed_by_user, changed_by_profile, old_data, new_data)
  VALUES (TG_TABLE_NAME, rid, TG_OP, auth.uid(),
          (SELECT id FROM profiles WHERE user_id = auth.uid() LIMIT 1), o, n);
  RETURN COALESCE(NEW, OLD);
END $$;
REVOKE EXECUTE ON FUNCTION audit_row() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['apontamentos','apontamento_field_values','absences','idle_blocks','team_days',
                           'employee_loans','employees','teams','projects','activities','activity_fields','profiles'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_' || t) THEN
      EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION audit_row()', 'trg_audit_' || t, t);
    END IF;
  END LOOP;
END $$;
