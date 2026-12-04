-- Filtro por projeto (além do de equipe) nas telas de preço: serve para separar, por exemplo, tipos de colheita.
DROP FUNCTION IF EXISTS pricing_tasks(date, date, uuid);
DROP FUNCTION IF EXISTS pricing_month_totals(date, date, uuid);
DROP FUNCTION IF EXISTS pricing_simulation(uuid, uuid, date, date);
DROP FUNCTION IF EXISTS apply_price_range(uuid, uuid, text, date, date, numeric);

CREATE FUNCTION pricing_tasks(p_from date, p_to date, p_team uuid DEFAULT NULL, p_project uuid DEFAULT NULL) RETURNS jsonb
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
     WHERE (p_team IS NULL OR r.team_id = p_team) AND (p_project IS NULL OR r.project_id = p_project)
     GROUP BY r.activity_id, ac.name
  ) t;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pricing_tasks(date, date, uuid, uuid) TO authenticated;

CREATE FUNCTION pricing_simulation(p_activity uuid, p_team uuid, p_from date, p_to date, p_project uuid DEFAULT NULL) RETURNS jsonb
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
        'project_id', r.project_id, 'project_name', pr.name, 'team_name', tm.name, 'basis', r.basis,
        'hours', round(r.hours, 4), 'qty', r.qty, 'qty_fv_id', r.qty_fv_id,
        'price', r.unit_value, 'is_exception', r.is_exception
      ) ORDER BY r.work_date, e.name, r.start_time), '[]'::jsonb)
  ) INTO v
  FROM pricing_records(p_from, p_to) r
  JOIN employees e ON e.id = r.employee_id
  LEFT JOIN projects pr ON pr.id = r.project_id
  LEFT JOIN teams tm ON tm.id = r.team_id
  WHERE r.activity_id = p_activity AND (p_team IS NULL OR r.team_id = p_team) AND (p_project IS NULL OR r.project_id = p_project);
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pricing_simulation(uuid, uuid, date, date, uuid) TO authenticated;

CREATE FUNCTION pricing_month_totals(p_from date, p_to date, p_team uuid DEFAULT NULL, p_project uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'employee_id', t.employee_id, 'name', t.name, 'total', round(t.total, 2), 'hours', round(t.hours, 1),
      'records', t.records, 'unpriced', t.unpriced
    ) ORDER BY t.total DESC, t.name), '[]'::jsonb) INTO v
  FROM (
    SELECT r.employee_id, e.name, count(*) AS records, sum(r.hours) AS hours,
           count(*) FILTER (WHERE r.unit_value IS NULL) AS unpriced,
           COALESCE(sum(r.unit_value * CASE WHEN r.basis = 'quantidade' THEN COALESCE(r.qty, 0) ELSE r.hours END), 0) AS total
      FROM pricing_records(p_from, p_to) r JOIN employees e ON e.id = r.employee_id
     WHERE (p_team IS NULL OR r.team_id = p_team) AND (p_project IS NULL OR r.project_id = p_project)
     GROUP BY r.employee_id, e.name
  ) t;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pricing_month_totals(date, date, uuid, uuid) TO authenticated;

CREATE FUNCTION apply_price_range(p_activity uuid, p_team uuid, p_basis text, p_from date, p_to date, p_value numeric, p_project uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE g record; n_groups int := 0; n_rec int := 0; n_exc int := 0;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF p_value IS NULL OR p_value < 0 THEN RAISE EXCEPTION 'Informe um valor válido.' USING ERRCODE = '22023'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 400 THEN RAISE EXCEPTION 'Período inválido.' USING ERRCODE = '22023'; END IF;
  IF p_team IS NULL THEN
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
  ELSE
    INSERT INTO apontamento_prices(apontamento_id, unit_value, is_exception)
    SELECT a.id, p_value,
           COALESCE((SELECT d.unit_value <> p_value FROM daily_prices d
                      WHERE d.work_date = a.work_date AND d.activity_id = a.activity_id AND d.project_id = a.project_id
                        AND d.basis = p_basis), false)
      FROM apontamentos a
     WHERE a.activity_id = p_activity AND a.team_id = p_team AND a.work_date BETWEEN p_from AND p_to
       AND (p_project IS NULL OR a.project_id = p_project)
       AND pay_basis(a.activity_id, a.no_quantity) = p_basis
    ON CONFLICT (apontamento_id) DO UPDATE SET unit_value = EXCLUDED.unit_value, is_exception = EXCLUDED.is_exception;
    GET DIAGNOSTICS n_rec = ROW_COUNT;
    SELECT count(DISTINCT (a.work_date, a.project_id)) INTO n_groups FROM apontamentos a
     WHERE a.activity_id = p_activity AND a.team_id = p_team AND a.work_date BETWEEN p_from AND p_to
       AND (p_project IS NULL OR a.project_id = p_project) AND pay_basis(a.activity_id, a.no_quantity) = p_basis;
  END IF;
  RETURN jsonb_build_object('groups', n_groups, 'records', n_rec, 'exceptions_kept', n_exc);
END $$;
GRANT EXECUTE ON FUNCTION apply_price_range(uuid, uuid, text, date, date, numeric, uuid) TO authenticated;
