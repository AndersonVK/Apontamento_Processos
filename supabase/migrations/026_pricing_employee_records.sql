-- Todos os lançamentos de um funcionário no período (todas as tarefas), para a tela central do simulador.
CREATE OR REPLACE FUNCTION pricing_employee_records(p_employee uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 400 THEN
    RAISE EXCEPTION 'Período inválido.' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_build_object(
    'name', (SELECT e.name FROM employees e WHERE e.id = p_employee),
    'records', COALESCE(jsonb_agg(jsonb_build_object(
        'id', r.id, 'employee_id', r.employee_id, 'name', e.name, 'work_date', r.work_date,
        'start_time', to_char(r.start_time, 'HH24:MI'), 'end_time', to_char(r.end_time, 'HH24:MI'),
        'project_id', r.project_id, 'project_name', pr.name, 'team_name', tm.name, 'basis', r.basis,
        'hours', round(r.hours, 4), 'qty', r.qty, 'qty_fv_id', r.qty_fv_id,
        'price', r.unit_value, 'is_exception', r.is_exception,
        'activity_id', r.activity_id, 'activity_name', ac.name,
        'unit', (SELECT f.unit FROM activity_fields f WHERE f.activity_id = r.activity_id AND f.name = 'Quantidade' LIMIT 1),
        'qty_field_id', (SELECT f.id FROM activity_fields f WHERE f.activity_id = r.activity_id AND f.name = 'Quantidade' LIMIT 1)
      ) ORDER BY r.work_date, r.start_time, ac.name), '[]'::jsonb)
  ) INTO v
  FROM pricing_records(p_from, p_to) r
  JOIN employees e ON e.id = r.employee_id
  JOIN activities ac ON ac.id = r.activity_id
  LEFT JOIN projects pr ON pr.id = r.project_id
  LEFT JOIN teams tm ON tm.id = r.team_id
  WHERE r.employee_id = p_employee;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION pricing_employee_records(uuid, date, date) TO authenticated;
