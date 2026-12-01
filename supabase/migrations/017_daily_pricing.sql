-- Precificação diária: preço de referência por atividade (e opcionalmente por projeto),
-- preço do dia por grupo (atividade + projeto + data), aplicado aos apontamentos do grupo.
-- Exceção por pessoa fica marcada em apontamento_prices.is_exception.

ALTER TABLE apontamento_prices ADD COLUMN IF NOT EXISTS is_exception boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS activity_reference_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_id uuid NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  project_id uuid REFERENCES projects(id) ON DELETE CASCADE,
  unit_value numeric(12,4) NOT NULL CHECK (unit_value >= 0),
  updated_by uuid REFERENCES profiles(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ref_price ON activity_reference_prices (activity_id, COALESCE(project_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE TABLE IF NOT EXISTS daily_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_date date NOT NULL,
  activity_id uuid NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  unit_value numeric(12,4) NOT NULL CHECK (unit_value >= 0),
  set_by uuid REFERENCES profiles(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (work_date, activity_id, project_id)
);
CREATE INDEX IF NOT EXISTS idx_daily_prices_group ON daily_prices (activity_id, project_id, work_date);

ALTER TABLE activity_reference_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_prices ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON activity_reference_prices, daily_prices TO authenticated;
CREATE POLICY ref_prices_manage ON activity_reference_prices FOR ALL
  USING (my_role() IN ('director', 'manager')) WITH CHECK (my_role() IN ('director', 'manager'));
CREATE POLICY daily_prices_manage ON daily_prices FOR ALL
  USING (my_role() IN ('director', 'manager')) WITH CHECK (my_role() IN ('director', 'manager'));

CREATE OR REPLACE FUNCTION ref_prices_stamp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := COALESCE((SELECT id FROM profiles WHERE user_id = auth.uid() LIMIT 1), NEW.updated_by);
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION ref_prices_stamp() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_ref_prices_stamp') THEN
    CREATE TRIGGER trg_ref_prices_stamp BEFORE INSERT OR UPDATE ON activity_reference_prices FOR EACH ROW EXECUTE FUNCTION ref_prices_stamp();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_activity_reference_prices') THEN
    CREATE TRIGGER trg_audit_activity_reference_prices AFTER INSERT OR UPDATE OR DELETE ON activity_reference_prices FOR EACH ROW EXECUTE FUNCTION audit_row();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_daily_prices') THEN
    CREATE TRIGGER trg_audit_daily_prices AFTER INSERT OR UPDATE OR DELETE ON daily_prices FOR EACH ROW EXECUTE FUNCTION audit_row();
  END IF;
END $$;

-- Apontamento novo (ou que mudou de grupo) numa data já precificada recebe o preço do dia
CREATE OR REPLACE FUNCTION apply_daily_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v numeric;
BEGIN
  SELECT unit_value INTO v FROM daily_prices
   WHERE work_date = NEW.work_date AND activity_id = NEW.activity_id AND project_id = NEW.project_id;
  IF v IS NOT NULL THEN
    INSERT INTO apontamento_prices(apontamento_id, unit_value, is_exception) VALUES (NEW.id, v, false)
    ON CONFLICT (apontamento_id) DO UPDATE SET unit_value = EXCLUDED.unit_value
      WHERE apontamento_prices.is_exception = false;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION apply_daily_price() FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_apply_daily_price') THEN
    CREATE TRIGGER trg_apply_daily_price AFTER INSERT OR UPDATE OF activity_id, project_id, work_date ON apontamentos
      FOR EACH ROW EXECUTE FUNCTION apply_daily_price();
  END IF;
END $$;

-- Define o preço do dia para um grupo e aplica aos apontamentos do grupo (exceções por pessoa ficam)
CREATE OR REPLACE FUNCTION set_daily_price(p_date date, p_activity uuid, p_project uuid, p_value numeric)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF my_role() NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF p_value IS NULL OR p_value < 0 THEN RAISE EXCEPTION 'Informe um valor válido.' USING ERRCODE = '22023'; END IF;
  INSERT INTO daily_prices(work_date, activity_id, project_id, unit_value, set_by)
  VALUES (p_date, p_activity, p_project, p_value, (SELECT id FROM profiles WHERE user_id = auth.uid() LIMIT 1))
  ON CONFLICT (work_date, activity_id, project_id)
  DO UPDATE SET unit_value = EXCLUDED.unit_value, set_by = EXCLUDED.set_by, set_at = now();
  INSERT INTO apontamento_prices(apontamento_id, unit_value, is_exception)
  SELECT a.id, p_value, false FROM apontamentos a
   WHERE a.work_date = p_date AND a.activity_id = p_activity AND a.project_id = p_project
  ON CONFLICT (apontamento_id) DO UPDATE SET unit_value = EXCLUDED.unit_value
    WHERE apontamento_prices.is_exception = false;
END $$;
GRANT EXECUTE ON FUNCTION set_daily_price(date, uuid, uuid, numeric) TO authenticated;

-- Confirma vários grupos de uma vez: p_items = [{activity_id, project_id, value}]
CREATE OR REPLACE FUNCTION confirm_daily_prices(p_date date, p_items jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE it jsonb; n integer := 0;
BEGIN
  FOR it IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) LOOP
    PERFORM set_daily_price(p_date, (it->>'activity_id')::uuid, (it->>'project_id')::uuid, (it->>'value')::numeric);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
GRANT EXECUTE ON FUNCTION confirm_daily_prices(date, jsonb) TO authenticated;

-- Exceção por pessoa: p_value NULL volta ao preço do grupo
CREATE OR REPLACE FUNCTION set_person_price(p_date date, p_activity uuid, p_project uuid, p_employee uuid, p_value numeric)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE g numeric;
BEGIN
  IF my_role() NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF p_value IS NULL THEN
    SELECT unit_value INTO g FROM daily_prices WHERE work_date = p_date AND activity_id = p_activity AND project_id = p_project;
    IF g IS NULL THEN RAISE EXCEPTION 'Defina primeiro o preço do grupo.' USING ERRCODE = '22023'; END IF;
    UPDATE apontamento_prices ap SET unit_value = g, is_exception = false
      FROM apontamentos a WHERE ap.apontamento_id = a.id AND a.work_date = p_date AND a.activity_id = p_activity
       AND a.project_id = p_project AND a.employee_id = p_employee;
  ELSE
    IF p_value < 0 THEN RAISE EXCEPTION 'Informe um valor válido.' USING ERRCODE = '22023'; END IF;
    INSERT INTO apontamento_prices(apontamento_id, unit_value, is_exception)
    SELECT a.id, p_value, true FROM apontamentos a
     WHERE a.work_date = p_date AND a.activity_id = p_activity AND a.project_id = p_project AND a.employee_id = p_employee
    ON CONFLICT (apontamento_id) DO UPDATE SET unit_value = EXCLUDED.unit_value, is_exception = true;
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION set_person_price(date, uuid, uuid, uuid, numeric) TO authenticated;

-- Dias anteriores (últimos 14) com algum grupo ainda sem preço do dia
CREATE OR REPLACE FUNCTION pricing_pending_days() RETURNS TABLE (work_date date)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT DISTINCT a.work_date FROM apontamentos a
   WHERE a.work_date < app_today() AND a.work_date >= app_today() - 14
     AND my_role() IN ('director', 'manager')
     AND NOT EXISTS (SELECT 1 FROM daily_prices d WHERE d.work_date = a.work_date
                      AND d.activity_id = a.activity_id AND d.project_id = a.project_id)
   ORDER BY 1;
$$;
GRANT EXECUTE ON FUNCTION pricing_pending_days() TO authenticated;

-- Tudo que a tela de preços precisa para um dia, em uma chamada só (apenas gerente/diretor).
-- Horas descontam o almoço da jornada daquela data; a produção do dia é comparada com os 7 dias anteriores.
CREATE OR REPLACE FUNCTION pricing_day(p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  IF my_role() NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  WITH base AS (
    SELECT a.id, a.employee_id, a.activity_id, a.project_id, a.work_date,
      GREATEST(0, EXTRACT(EPOCH FROM (a.end_time - a.start_time)) / 60.0 - COALESCE((
        SELECT GREATEST(0, EXTRACT(EPOCH FROM (LEAST(a.end_time, sc.break_end) - GREATEST(a.start_time, sc.break_start))) / 60.0)
          FROM schedule_for(a.employee_id, employee_team_on(a.employee_id, a.work_date), a.work_date) sc
         WHERE sc.break_start IS NOT NULL AND sc.break_end IS NOT NULL), 0)) AS minutes,
      (SELECT CASE WHEN fv.value ~ '^-?[0-9]+([.,][0-9]+)?$' THEN replace(fv.value, ',', '.')::numeric END
         FROM apontamento_field_values fv JOIN activity_fields f ON f.id = fv.field_id AND f.name = 'Quantidade'
        WHERE fv.apontamento_id = a.id LIMIT 1) AS qty,
      ap.unit_value, COALESCE(ap.is_exception, false) AS is_exception
    FROM apontamentos a LEFT JOIN apontamento_prices ap ON ap.apontamento_id = a.id
    WHERE a.work_date BETWEEN p_date - 7 AND p_date
  ),
  today AS (SELECT * FROM base WHERE work_date = p_date),
  groups AS (SELECT DISTINCT activity_id, project_id FROM today),
  ppl AS (
    SELECT t.activity_id, t.project_id, t.employee_id, e.name,
           sum(t.minutes) / 60.0 AS hours, sum(t.qty) AS qty,
           bool_or(t.is_exception) AS is_exception,
           max(t.unit_value) FILTER (WHERE t.is_exception) AS exc_value
      FROM today t JOIN employees e ON e.id = t.employee_id
     GROUP BY 1, 2, 3, 4
  ),
  prev AS (
    SELECT activity_id, project_id, sum(qty) AS qty, sum(minutes) / 60.0 AS hours
      FROM base WHERE work_date < p_date GROUP BY 1, 2
  )
  SELECT jsonb_build_object('date', p_date, 'groups', COALESCE(jsonb_agg(g.j ORDER BY g.aname, g.pname), '[]'::jsonb)) INTO v
  FROM (
    SELECT ac.name AS aname, pr.name AS pname, jsonb_build_object(
      'activity_id', gr.activity_id, 'activity_name', ac.name, 'project_id', gr.project_id, 'project_name', pr.name,
      'has_qty', EXISTS (SELECT 1 FROM activity_fields f WHERE f.activity_id = gr.activity_id AND f.name = 'Quantidade'),
      'unit', (SELECT f.unit FROM activity_fields f WHERE f.activity_id = gr.activity_id AND f.name = 'Quantidade' LIMIT 1),
      'ref_price', COALESCE(
         (SELECT r.unit_value FROM activity_reference_prices r WHERE r.activity_id = gr.activity_id AND r.project_id = gr.project_id),
         (SELECT r.unit_value FROM activity_reference_prices r WHERE r.activity_id = gr.activity_id AND r.project_id IS NULL)),
      'daily_price', (SELECT d.unit_value FROM daily_prices d WHERE d.work_date = p_date AND d.activity_id = gr.activity_id AND d.project_id = gr.project_id),
      'prev_price', (SELECT d.unit_value FROM daily_prices d WHERE d.work_date < p_date AND d.activity_id = gr.activity_id AND d.project_id = gr.project_id ORDER BY d.work_date DESC LIMIT 1),
      'prev_date', (SELECT d.work_date FROM daily_prices d WHERE d.work_date < p_date AND d.activity_id = gr.activity_id AND d.project_id = gr.project_id ORDER BY d.work_date DESC LIMIT 1),
      'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('date', h.work_date, 'value', h.unit_value) ORDER BY h.work_date)
                             FROM (SELECT d.work_date, d.unit_value FROM daily_prices d
                                    WHERE d.work_date < p_date AND d.activity_id = gr.activity_id AND d.project_id = gr.project_id
                                    ORDER BY d.work_date DESC LIMIT 7) h), '[]'::jsonb),
      'prev_qty', pv.qty, 'prev_hours', pv.hours,
      'people', COALESCE((SELECT jsonb_agg(jsonb_build_object('employee_id', p.employee_id, 'name', p.name,
                           'hours', round(p.hours, 2), 'qty', p.qty, 'is_exception', p.is_exception, 'exc_value', p.exc_value) ORDER BY p.name)
                            FROM ppl p WHERE p.activity_id = gr.activity_id AND p.project_id = gr.project_id), '[]'::jsonb)
    ) AS j
    FROM groups gr
    JOIN activities ac ON ac.id = gr.activity_id
    JOIN projects pr ON pr.id = gr.project_id
    LEFT JOIN prev pv ON pv.activity_id = gr.activity_id AND pv.project_id = gr.project_id
  ) g;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pricing_day(date) TO authenticated;

-- Preços já importados: o preço do dia de cada grupo é o mais comum; quem ficou diferente vira exceção.
INSERT INTO daily_prices(work_date, activity_id, project_id, unit_value)
SELECT g.work_date, g.activity_id, g.project_id, g.mode_price
  FROM (SELECT a.work_date, a.activity_id, a.project_id, mode() WITHIN GROUP (ORDER BY ap.unit_value) AS mode_price
          FROM apontamentos a JOIN apontamento_prices ap ON ap.apontamento_id = a.id GROUP BY 1, 2, 3) g
ON CONFLICT (work_date, activity_id, project_id) DO NOTHING;
UPDATE apontamento_prices ap SET is_exception = true
  FROM apontamentos a JOIN daily_prices d ON d.work_date = a.work_date AND d.activity_id = a.activity_id AND d.project_id = a.project_id
 WHERE ap.apontamento_id = a.id AND ap.unit_value <> d.unit_value;
