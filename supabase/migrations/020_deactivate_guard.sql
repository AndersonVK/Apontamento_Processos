-- Desativar com data: não pode ficar antes de lançamentos já feitos (eles perderiam a equipe).
CREATE OR REPLACE FUNCTION set_employee_membership(
  p_employee uuid, p_team uuid, p_active boolean, p_effective date DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_last date;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager', 'leader') THEN
    RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501';
  END IF;
  IF NOT p_active AND p_effective IS NOT NULL THEN
    SELECT max(d) INTO v_last FROM (
      SELECT max(work_date) d FROM apontamentos WHERE employee_id = p_employee
      UNION ALL SELECT max(work_date) FROM absences WHERE employee_id = p_employee
      UNION ALL SELECT max(work_date) FROM idle_blocks WHERE employee_id = p_employee
    ) x;
    IF v_last IS NOT NULL AND v_last >= p_effective THEN
      RAISE EXCEPTION 'Não é possível desativar a partir de %: já existem lançamentos até %. Escolha uma data posterior.',
        to_char(p_effective, 'DD/MM/YYYY'), to_char(v_last, 'DD/MM/YYYY') USING ERRCODE = 'P0001';
    END IF;
  END IF;
  PERFORM set_config('app.effective_date', COALESCE(p_effective::text, ''), true);
  UPDATE employees SET team_id = p_team, active = p_active WHERE id = p_employee;
  PERFORM set_config('app.effective_date', '', true);
END $$;
