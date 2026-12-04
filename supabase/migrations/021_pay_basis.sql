-- Base de pagamento: "quantidade" (preço x quantidade) ou "hora" (preço x horas).
-- O líder pode lançar sem quantidade ("pagar por hora"); o preço do dia passa a ser por
-- (data + atividade + projeto + base), então preço por metro e preço por hora não se misturam.

ALTER TABLE apontamentos ADD COLUMN IF NOT EXISTS no_quantity boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION pay_basis(p_activity uuid, p_no_quantity boolean) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN p_no_quantity OR NOT EXISTS (
           SELECT 1 FROM activity_fields f WHERE f.activity_id = p_activity AND f.name = 'Quantidade')
         THEN 'hora' ELSE 'quantidade' END;
$$;
REVOKE EXECUTE ON FUNCTION pay_basis(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pay_basis(uuid, boolean) TO authenticated;

-- Lançamentos antigos de atividade com quantidade que ficaram sem número: pagos por hora.
UPDATE apontamentos a SET no_quantity = true
 WHERE EXISTS (SELECT 1 FROM activity_fields f WHERE f.activity_id = a.activity_id AND f.name = 'Quantidade')
   AND NOT EXISTS (SELECT 1 FROM apontamento_field_values fv JOIN activity_fields f ON f.id = fv.field_id AND f.name = 'Quantidade'
                    WHERE fv.apontamento_id = a.id AND fv.value ~ '^-?[0-9]+([.,][0-9]+)?$');

ALTER TABLE daily_prices ADD COLUMN IF NOT EXISTS basis text NOT NULL DEFAULT 'quantidade' CHECK (basis IN ('quantidade', 'hora'));
ALTER TABLE daily_prices DROP CONSTRAINT IF EXISTS daily_prices_work_date_activity_id_project_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_daily_prices_group ON daily_prices (work_date, activity_id, project_id, basis);

-- Separa os preços do dia já gravados por base.
DO $$
BEGIN
  CREATE TEMP TABLE _rb ON COMMIT DROP AS
    SELECT a.id, a.work_date d, a.activity_id act, a.project_id pr, pay_basis(a.activity_id, a.no_quantity) basis, ap.unit_value price
      FROM apontamentos a LEFT JOIN apontamento_prices ap ON ap.apontamento_id = a.id
     WHERE EXISTS (SELECT 1 FROM daily_prices dp WHERE dp.work_date = a.work_date AND dp.activity_id = a.activity_id AND dp.project_id = a.project_id);

  UPDATE daily_prices dp SET basis = COALESCE(
    (SELECT r.basis FROM _rb r WHERE r.d = dp.work_date AND r.act = dp.activity_id AND r.pr = dp.project_id AND r.price = dp.unit_value
      GROUP BY r.basis ORDER BY count(*) DESC, r.basis LIMIT 1),
    pay_basis(dp.activity_id, false));

  INSERT INTO daily_prices(work_date, activity_id, project_id, basis, unit_value)
  SELECT r.d, r.act, r.pr, r.basis, mode() WITHIN GROUP (ORDER BY r.price)
    FROM _rb r
   WHERE r.price IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM daily_prices dp WHERE dp.work_date = r.d AND dp.activity_id = r.act AND dp.project_id = r.pr AND dp.basis = r.basis)
   GROUP BY r.d, r.act, r.pr, r.basis;

  UPDATE apontamento_prices ap SET is_exception = (ap.unit_value <> dp.unit_value)
    FROM _rb r JOIN daily_prices dp ON dp.work_date = r.d AND dp.activity_id = r.act AND dp.project_id = r.pr AND dp.basis = r.basis
   WHERE ap.apontamento_id = r.id;

  INSERT INTO apontamento_prices(apontamento_id, unit_value, is_exception)
  SELECT r.id, dp.unit_value, false
    FROM _rb r JOIN daily_prices dp ON dp.work_date = r.d AND dp.activity_id = r.act AND dp.project_id = r.pr AND dp.basis = r.basis
   WHERE r.price IS NULL
  ON CONFLICT (apontamento_id) DO NOTHING;
END $$;

-- Apontamento novo (ou que mudou de grupo/base) recebe o preço do dia da sua base
CREATE OR REPLACE FUNCTION apply_daily_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v numeric;
BEGIN
  IF TG_OP = 'UPDATE' AND pay_basis(OLD.activity_id, OLD.no_quantity) IS DISTINCT FROM pay_basis(NEW.activity_id, NEW.no_quantity) THEN
    DELETE FROM apontamento_prices WHERE apontamento_id = NEW.id;  -- o preço antigo era de outra base
  END IF;
  SELECT unit_value INTO v FROM daily_prices
   WHERE work_date = NEW.work_date AND activity_id = NEW.activity_id AND project_id = NEW.project_id
     AND basis = pay_basis(NEW.activity_id, NEW.no_quantity);
  IF v IS NOT NULL THEN
    INSERT INTO apontamento_prices(apontamento_id, unit_value, is_exception) VALUES (NEW.id, v, false)
    ON CONFLICT (apontamento_id) DO UPDATE SET unit_value = EXCLUDED.unit_value
      WHERE apontamento_prices.is_exception = false;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_apply_daily_price ON apontamentos;
CREATE TRIGGER trg_apply_daily_price AFTER INSERT OR UPDATE OF activity_id, project_id, work_date, no_quantity ON apontamentos
  FOR EACH ROW EXECUTE FUNCTION apply_daily_price();

-- Preço do dia de um grupo (atividade + projeto + base), aplicado aos apontamentos dele
CREATE OR REPLACE FUNCTION set_daily_price(p_date date, p_activity uuid, p_project uuid, p_basis text, p_value numeric)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF p_value IS NULL OR p_value < 0 THEN RAISE EXCEPTION 'Informe um valor válido.' USING ERRCODE = '22023'; END IF;
  IF p_basis NOT IN ('quantidade', 'hora') THEN RAISE EXCEPTION 'Base de pagamento inválida.' USING ERRCODE = '22023'; END IF;
  INSERT INTO daily_prices(work_date, activity_id, project_id, basis, unit_value, set_by)
  VALUES (p_date, p_activity, p_project, p_basis, p_value, (SELECT id FROM profiles WHERE user_id = auth.uid() LIMIT 1))
  ON CONFLICT (work_date, activity_id, project_id, basis)
  DO UPDATE SET unit_value = EXCLUDED.unit_value, set_by = EXCLUDED.set_by, set_at = now();
  INSERT INTO apontamento_prices(apontamento_id, unit_value, is_exception)
  SELECT a.id, p_value, false FROM apontamentos a
   WHERE a.work_date = p_date AND a.activity_id = p_activity AND a.project_id = p_project
     AND pay_basis(a.activity_id, a.no_quantity) = p_basis
  ON CONFLICT (apontamento_id) DO UPDATE SET unit_value = EXCLUDED.unit_value
    WHERE apontamento_prices.is_exception = false;
END $$;
GRANT EXECUTE ON FUNCTION set_daily_price(date, uuid, uuid, text, numeric) TO authenticated;

-- compatibilidade com o app antigo: usa a base normal da atividade
CREATE OR REPLACE FUNCTION set_daily_price(p_date date, p_activity uuid, p_project uuid, p_value numeric)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  SELECT set_daily_price(p_date, p_activity, p_project, pay_basis(p_activity, false), p_value);
$$;

CREATE OR REPLACE FUNCTION confirm_daily_prices(p_date date, p_items jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE it jsonb; n integer := 0;
BEGIN
  FOR it IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) LOOP
    PERFORM set_daily_price(p_date, (it->>'activity_id')::uuid, (it->>'project_id')::uuid,
                            COALESCE(it->>'basis', pay_basis((it->>'activity_id')::uuid, false)), (it->>'value')::numeric);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Exceção por pessoa (p_value NULL volta ao preço do grupo)
CREATE OR REPLACE FUNCTION set_person_price(p_date date, p_activity uuid, p_project uuid, p_basis text, p_employee uuid, p_value numeric)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE g numeric;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF p_value IS NULL THEN
    SELECT unit_value INTO g FROM daily_prices WHERE work_date = p_date AND activity_id = p_activity AND project_id = p_project AND basis = p_basis;
    IF g IS NULL THEN RAISE EXCEPTION 'Defina primeiro o preço do grupo.' USING ERRCODE = '22023'; END IF;
    UPDATE apontamento_prices ap SET unit_value = g, is_exception = false
      FROM apontamentos a WHERE ap.apontamento_id = a.id AND a.work_date = p_date AND a.activity_id = p_activity
       AND a.project_id = p_project AND a.employee_id = p_employee AND pay_basis(a.activity_id, a.no_quantity) = p_basis;
  ELSE
    IF p_value < 0 THEN RAISE EXCEPTION 'Informe um valor válido.' USING ERRCODE = '22023'; END IF;
    INSERT INTO apontamento_prices(apontamento_id, unit_value, is_exception)
    SELECT a.id, p_value, true FROM apontamentos a
     WHERE a.work_date = p_date AND a.activity_id = p_activity AND a.project_id = p_project AND a.employee_id = p_employee
       AND pay_basis(a.activity_id, a.no_quantity) = p_basis
    ON CONFLICT (apontamento_id) DO UPDATE SET unit_value = EXCLUDED.unit_value, is_exception = true;
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION set_person_price(date, uuid, uuid, text, uuid, numeric) TO authenticated;

CREATE OR REPLACE FUNCTION set_person_price(p_date date, p_activity uuid, p_project uuid, p_employee uuid, p_value numeric)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  SELECT set_person_price(p_date, p_activity, p_project, pay_basis(p_activity, false), p_employee, p_value);
$$;

CREATE OR REPLACE FUNCTION pricing_pending_days() RETURNS TABLE (work_date date)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT DISTINCT a.work_date FROM apontamentos a
   WHERE a.work_date < app_today() AND a.work_date >= app_today() - 14
     AND COALESCE(my_role(), '') IN ('director', 'manager')
     AND NOT EXISTS (SELECT 1 FROM daily_prices d WHERE d.work_date = a.work_date
                      AND d.activity_id = a.activity_id AND d.project_id = a.project_id
                      AND d.basis = pay_basis(a.activity_id, a.no_quantity))
   ORDER BY 1;
$$;

CREATE OR REPLACE FUNCTION pricing_day(p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  WITH base AS (
    SELECT a.id, a.employee_id, a.activity_id, a.project_id, a.work_date,
      pay_basis(a.activity_id, a.no_quantity) AS basis,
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
  groups AS (SELECT DISTINCT activity_id, project_id, basis FROM today),
  ppl AS (
    SELECT t.activity_id, t.project_id, t.basis, t.employee_id, e.name,
           sum(t.minutes) / 60.0 AS hours, sum(t.qty) AS qty,
           bool_or(t.is_exception) AS is_exception,
           max(t.unit_value) FILTER (WHERE t.is_exception) AS exc_value
      FROM today t JOIN employees e ON e.id = t.employee_id
     GROUP BY 1, 2, 3, 4, 5
  ),
  prev AS (
    SELECT activity_id, project_id, basis, sum(qty) AS qty, sum(minutes) / 60.0 AS hours
      FROM base WHERE work_date < p_date GROUP BY 1, 2, 3
  )
  SELECT jsonb_build_object('date', p_date, 'groups', COALESCE(jsonb_agg(g.j ORDER BY g.aname, g.pname, g.basis), '[]'::jsonb)) INTO v
  FROM (
    SELECT ac.name AS aname, pr.name AS pname, gr.basis AS basis, jsonb_build_object(
      'activity_id', gr.activity_id, 'activity_name', ac.name, 'project_id', gr.project_id, 'project_name', pr.name,
      'basis', gr.basis,
      'has_qty', gr.basis = 'quantidade',
      'activity_has_qty', EXISTS (SELECT 1 FROM activity_fields f WHERE f.activity_id = gr.activity_id AND f.name = 'Quantidade'),
      'unit', (SELECT f.unit FROM activity_fields f WHERE f.activity_id = gr.activity_id AND f.name = 'Quantidade' LIMIT 1),
      'ref_price', CASE WHEN gr.basis = pay_basis(gr.activity_id, false) THEN COALESCE(
         (SELECT r.unit_value FROM activity_reference_prices r WHERE r.activity_id = gr.activity_id AND r.project_id = gr.project_id),
         (SELECT r.unit_value FROM activity_reference_prices r WHERE r.activity_id = gr.activity_id AND r.project_id IS NULL)) END,
      'daily_price', (SELECT d.unit_value FROM daily_prices d WHERE d.work_date = p_date AND d.activity_id = gr.activity_id AND d.project_id = gr.project_id AND d.basis = gr.basis),
      'prev_price', (SELECT d.unit_value FROM daily_prices d WHERE d.work_date < p_date AND d.activity_id = gr.activity_id AND d.project_id = gr.project_id AND d.basis = gr.basis ORDER BY d.work_date DESC LIMIT 1),
      'prev_date', (SELECT d.work_date FROM daily_prices d WHERE d.work_date < p_date AND d.activity_id = gr.activity_id AND d.project_id = gr.project_id AND d.basis = gr.basis ORDER BY d.work_date DESC LIMIT 1),
      'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('date', h.work_date, 'value', h.unit_value) ORDER BY h.work_date)
                             FROM (SELECT d.work_date, d.unit_value FROM daily_prices d
                                    WHERE d.work_date < p_date AND d.activity_id = gr.activity_id AND d.project_id = gr.project_id AND d.basis = gr.basis
                                    ORDER BY d.work_date DESC LIMIT 7) h), '[]'::jsonb),
      'prev_qty', pv.qty, 'prev_hours', pv.hours,
      'people', COALESCE((SELECT jsonb_agg(jsonb_build_object('employee_id', p.employee_id, 'name', p.name,
                           'hours', round(p.hours, 2), 'qty', p.qty, 'is_exception', p.is_exception, 'exc_value', p.exc_value) ORDER BY p.name)
                            FROM ppl p WHERE p.activity_id = gr.activity_id AND p.project_id = gr.project_id AND p.basis = gr.basis), '[]'::jsonb)
    ) AS j
    FROM groups gr
    JOIN activities ac ON ac.id = gr.activity_id
    JOIN projects pr ON pr.id = gr.project_id
    LEFT JOIN prev pv ON pv.activity_id = gr.activity_id AND pv.project_id = gr.project_id AND pv.basis = gr.basis
  ) g;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pricing_day(date) TO authenticated;
