-- Salvar lançamento em UMA ida ao servidor (antes: checar conflitos + gravar + gravar campos = 3 idas).
-- SECURITY INVOKER: RLS, gatilhos e trava de dia fechado continuam valendo como antes.
CREATE OR REPLACE FUNCTION save_apontamento(p_row jsonb, p_fields jsonb DEFAULT '[]'::jsonb, p_force boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_emp uuid := (p_row->>'employee_id')::uuid;
  v_date date := (p_row->>'work_date')::date;
  v_start time := (p_row->>'start_time')::time;
  v_end time := (p_row->>'end_time')::time;
  v_clash record;
  v_abs boolean;
  v_id uuid;
BEGIN
  IF NOT p_force THEN
    SELECT s, e INTO v_clash FROM (
      SELECT start_time s, end_time e FROM apontamentos WHERE employee_id = v_emp AND work_date = v_date
      UNION ALL
      SELECT start_time, end_time FROM idle_blocks WHERE employee_id = v_emp AND work_date = v_date
    ) x
    WHERE x.s < v_end AND x.e > v_start
    LIMIT 1;
    SELECT EXISTS (SELECT 1 FROM absences WHERE employee_id = v_emp AND work_date = v_date) INTO v_abs;
    IF v_clash.s IS NOT NULL OR v_abs THEN
      RETURN jsonb_build_object(
        'status', 'conflict',
        'overlap_start', v_clash.s, 'overlap_end', v_clash.e,
        'absence', v_abs);
    END IF;
  END IF;

  INSERT INTO apontamentos(employee_id, activity_id, project_id, leader_id, work_date, start_time, end_time, notes, no_quantity)
  VALUES (v_emp, (p_row->>'activity_id')::uuid, (p_row->>'project_id')::uuid, (p_row->>'leader_id')::uuid,
          v_date, v_start, v_end, NULLIF(p_row->>'notes', ''), COALESCE((p_row->>'no_quantity')::boolean, false))
  RETURNING id INTO v_id;

  INSERT INTO apontamento_field_values(apontamento_id, field_id, value)
  SELECT v_id, (f->>'field_id')::uuid, f->>'value' FROM jsonb_array_elements(p_fields) f;

  RETURN jsonb_build_object('status', 'ok', 'id', v_id);
END $$;

GRANT EXECUTE ON FUNCTION save_apontamento(jsonb, jsonb, boolean) TO authenticated;
