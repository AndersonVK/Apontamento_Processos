-- Simulador (versão desktop): lançamentos do período com ids, resumo por tarefa, totais por funcionário
-- e ações de preço (por lançamento e para todo o período).

-- Lançamentos com horas líquidas (almoço descontado), quantidade, preço e base de pagamento.
-- Só gerente/diretor enxergam linhas.
CREATE OR REPLACE FUNCTION pricing_records(p_from date, p_to date)
RETURNS TABLE (id uuid, activity_id uuid, project_id uuid, employee_id uuid, work_date date,
               start_time time, end_time time, basis text, hours numeric, qty numeric,
               unit_value numeric, is_exception boolean, qty_fv_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT a.id, a.activity_id, a.project_id, a.employee_id, a.work_date, a.start_time, a.end_time,
    pay_basis(a.activity_id, a.no_quantity) AS basis,
    GREATEST(0, EXTRACT(EPOCH FROM (a.end_time - a.start_time)) / 3600.0 - COALESCE((
      SELECT GREATEST(0, EXTRACT(EPOCH FROM (LEAST(a.end_time, sc.break_end) - GREATEST(a.start_time, sc.break_start))) / 3600.0)
        FROM schedule_for(a.employee_id, employee_team_on(a.employee_id, a.work_date), a.work_date) sc
       WHERE sc.break_start IS NOT NULL AND sc.break_end IS NOT NULL), 0))::numeric AS hours,
    q.qty, ap.unit_value, COALESCE(ap.is_exception, false), q.fv_id
  FROM apontamentos a
  LEFT JOIN apontamento_prices ap ON ap.apontamento_id = a.id
  LEFT JOIN LATERAL (
    SELECT CASE WHEN fv.value ~ '^-?[0-9]+([.,][0-9]+)?$' THEN replace(fv.value, ',', '.')::numeric END AS qty, fv.id AS fv_id
      FROM apontamento_field_values fv JOIN activity_fields f ON f.id = fv.field_id AND f.name = 'Quantidade'
     WHERE fv.apontamento_id = a.id LIMIT 1) q ON true
  WHERE a.work_date BETWEEN p_from AND p_to
    AND COALESCE(my_role(), '') IN ('director', 'manager')
    AND p_to - p_from <= 400;
$$;
GRANT EXECUTE ON FUNCTION pricing_records(date, date) TO authenticated;

-- Lista de tarefas executadas no período (com projeto opcional)
CREATE OR REPLACE FUNCTION pricing_tasks(p_from date, p_to date, p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'activity_id', t.activity_id, 'activity_name', t.name, 'records', t.records, 'people', t.people,
      'hours', round(t.hours, 1), 'priced', t.priced, 'hour_records', t.hour_records, 'total', round(t.total, 2)
    ) ORDER BY t.name), '[]'::jsonb) INTO v
  FROM (
    SELECT r.activity_id, ac.name, count(*) AS records, count(DISTINCT r.employee_id) AS people,
           sum(r.hours) AS hours, count(r.unit_value) AS priced,
           count(*) FILTER (WHERE r.basis = 'hora') AS hour_records,
           COALESCE(sum(r.unit_value * CASE WHEN r.basis = 'quantidade' THEN COALESCE(r.qty, 0) ELSE r.hours END), 0) AS total
      FROM pricing_records(p_from, p_to) r JOIN activities ac ON ac.id = r.activity_id
     WHERE p_project IS NULL OR r.project_id = p_project
     GROUP BY r.activity_id, ac.name
  ) t;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pricing_tasks(date, date, uuid) TO authenticated;

-- Lançamentos de uma tarefa (substitui a versão sem ids)
CREATE OR REPLACE FUNCTION pricing_simulation(p_activity uuid, p_project uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 400 THEN
    RAISE EXCEPTION 'Período inválido.' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_build_object(
    'has_qty', EXISTS (SELECT 1 FROM activity_fields f WHERE f.activity_id = p_activity AND f.name = 'Quantidade'),
    'unit', (SELECT f.unit FROM activity_fields f WHERE f.activity_id = p_activity AND f.name = 'Quantidade' LIMIT 1),
    'qty_field_id', (SELECT f.id FROM activity_fields f WHERE f.activity_id = p_activity AND f.name = 'Quantidade' LIMIT 1),
    'records', COALESCE(jsonb_agg(jsonb_build_object(
        'id', r.id, 'employee_id', r.employee_id, 'name', e.name, 'work_date', r.work_date,
        'start_time', to_char(r.start_time, 'HH24:MI'), 'end_time', to_char(r.end_time, 'HH24:MI'),
        'project_id', r.project_id, 'project_name', pr.name, 'basis', r.basis,
        'hours', round(r.hours, 4), 'qty', r.qty, 'qty_fv_id', r.qty_fv_id,
        'price', r.unit_value, 'is_exception', r.is_exception
      ) ORDER BY r.work_date, e.name, r.start_time), '[]'::jsonb)
  ) INTO v
  FROM pricing_records(p_from, p_to) r
  JOIN employees e ON e.id = r.employee_id
  LEFT JOIN projects pr ON pr.id = r.project_id
  WHERE r.activity_id = p_activity AND (p_project IS NULL OR r.project_id = p_project);
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pricing_simulation(uuid, uuid, date, date) TO authenticated;

-- Total real do período por funcionário (todas as tarefas)
CREATE OR REPLACE FUNCTION pricing_month_totals(p_from date, p_to date, p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'employee_id', t.employee_id, 'name', t.name, 'total', round(t.total, 2), 'hours', round(t.hours, 1),
      'records', t.records, 'unpriced', t.unpriced
    ) ORDER BY t.name), '[]'::jsonb) INTO v
  FROM (
    SELECT r.employee_id, e.name, count(*) AS records, sum(r.hours) AS hours,
           count(*) FILTER (WHERE r.unit_value IS NULL) AS unpriced,
           COALESCE(sum(r.unit_value * CASE WHEN r.basis = 'quantidade' THEN COALESCE(r.qty, 0) ELSE r.hours END), 0) AS total
      FROM pricing_records(p_from, p_to) r JOIN employees e ON e.id = r.employee_id
     WHERE p_project IS NULL OR r.project_id = p_project
     GROUP BY r.employee_id, e.name
  ) t;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pricing_month_totals(date, date, uuid) TO authenticated;

-- Preço de um lançamento (NULL remove). Fica como exceção quando difere do preço do dia do grupo.
CREATE OR REPLACE FUNCTION set_record_price(p_apontamento uuid, p_value numeric) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE a apontamentos%ROWTYPE; g numeric; b text;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO a FROM apontamentos WHERE id = p_apontamento;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lançamento não encontrado.' USING ERRCODE = 'P0002'; END IF;
  IF p_value IS NULL THEN
    DELETE FROM apontamento_prices WHERE apontamento_id = p_apontamento;
    RETURN;
  END IF;
  IF p_value < 0 THEN RAISE EXCEPTION 'Informe um valor válido.' USING ERRCODE = '22023'; END IF;
  b := pay_basis(a.activity_id, a.no_quantity);
  SELECT unit_value INTO g FROM daily_prices
   WHERE work_date = a.work_date AND activity_id = a.activity_id AND project_id = a.project_id AND basis = b;
  INSERT INTO apontamento_prices(apontamento_id, unit_value, is_exception)
  VALUES (p_apontamento, p_value, g IS NOT NULL AND p_value <> g)
  ON CONFLICT (apontamento_id) DO UPDATE SET unit_value = EXCLUDED.unit_value, is_exception = EXCLUDED.is_exception;
END $$;
GRANT EXECUTE ON FUNCTION set_record_price(uuid, numeric) TO authenticated;

-- Aplica um preço a todos os dias do período (um preço do dia por dia/projeto; exceções ficam)
CREATE OR REPLACE FUNCTION apply_price_range(p_activity uuid, p_project uuid, p_basis text, p_from date, p_to date, p_value numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE g record; n_groups int := 0; n_rec int := 0; n_exc int := 0;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF p_value IS NULL OR p_value < 0 THEN RAISE EXCEPTION 'Informe um valor válido.' USING ERRCODE = '22023'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 400 THEN RAISE EXCEPTION 'Período inválido.' USING ERRCODE = '22023'; END IF;
  FOR g IN
    SELECT DISTINCT a.work_date, a.project_id FROM apontamentos a
     WHERE a.activity_id = p_activity AND a.work_date BETWEEN p_from AND p_to
       AND (p_project IS NULL OR a.project_id = p_project)
       AND pay_basis(a.activity_id, a.no_quantity) = p_basis
  LOOP
    PERFORM set_daily_price(g.work_date, p_activity, g.project_id, p_basis, p_value);
    n_groups := n_groups + 1;
  END LOOP;
  SELECT count(*) FILTER (WHERE NOT COALESCE(ap.is_exception, false)), count(*) FILTER (WHERE COALESCE(ap.is_exception, false))
    INTO n_rec, n_exc
    FROM apontamentos a LEFT JOIN apontamento_prices ap ON ap.apontamento_id = a.id
   WHERE a.activity_id = p_activity AND a.work_date BETWEEN p_from AND p_to
     AND (p_project IS NULL OR a.project_id = p_project) AND pay_basis(a.activity_id, a.no_quantity) = p_basis;
  RETURN jsonb_build_object('groups', n_groups, 'records', n_rec, 'exceptions_kept', n_exc);
END $$;
GRANT EXECUTE ON FUNCTION apply_price_range(uuid, uuid, text, date, date, numeric) TO authenticated;
