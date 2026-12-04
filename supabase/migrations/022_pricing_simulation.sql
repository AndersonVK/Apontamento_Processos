-- Simulador de preço: lançamentos de uma atividade no período, com horas líquidas (almoço descontado),
-- quantidade e preço. Os cálculos (faixa de preço, filtros de distorção) são feitos no app.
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
    'records', COALESCE(jsonb_agg(jsonb_build_object(
        'employee_id', r.employee_id, 'name', r.name, 'work_date', r.work_date,
        'project_id', r.project_id, 'project_name', r.project_name, 'basis', r.basis,
        'hours', round(r.hours::numeric, 4), 'qty', r.qty, 'price', r.unit_value, 'is_exception', r.is_exception
      ) ORDER BY r.work_date, r.name), '[]'::jsonb)
  ) INTO v
  FROM (
    SELECT a.employee_id, e.name, a.work_date, a.project_id, pr.name AS project_name,
      pay_basis(a.activity_id, a.no_quantity) AS basis,
      GREATEST(0, EXTRACT(EPOCH FROM (a.end_time - a.start_time)) / 3600.0 - COALESCE((
        SELECT GREATEST(0, EXTRACT(EPOCH FROM (LEAST(a.end_time, sc.break_end) - GREATEST(a.start_time, sc.break_start))) / 3600.0)
          FROM schedule_for(a.employee_id, employee_team_on(a.employee_id, a.work_date), a.work_date) sc
         WHERE sc.break_start IS NOT NULL AND sc.break_end IS NOT NULL), 0)) AS hours,
      (SELECT CASE WHEN fv.value ~ '^-?[0-9]+([.,][0-9]+)?$' THEN replace(fv.value, ',', '.')::numeric END
         FROM apontamento_field_values fv JOIN activity_fields f ON f.id = fv.field_id AND f.name = 'Quantidade'
        WHERE fv.apontamento_id = a.id LIMIT 1) AS qty,
      ap.unit_value, COALESCE(ap.is_exception, false) AS is_exception
    FROM apontamentos a
    JOIN employees e ON e.id = a.employee_id
    LEFT JOIN projects pr ON pr.id = a.project_id
    LEFT JOIN apontamento_prices ap ON ap.apontamento_id = a.id
    WHERE a.activity_id = p_activity AND (p_project IS NULL OR a.project_id = p_project)
      AND a.work_date BETWEEN p_from AND p_to
  ) r;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pricing_simulation(uuid, uuid, date, date) TO authenticated;
