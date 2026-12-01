-- Alterar a data de início do funcionário (só diretor/gerente).
-- Move o início da primeira participação em equipe junto. Regras: não pode ser futura; não pode ficar depois
-- de lançamentos já feitos; não reescreve dias fechados da equipe; não passa da primeira troca de equipe.
CREATE OR REPLACE FUNCTION set_employee_start(p_employee uuid, p_date date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old date;
  h record;
  v_lc date;
  v_from date;
  v_to date;
  v_first date;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN
    RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501';
  END IF;
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'Informe a data de início.' USING ERRCODE = '22023';
  END IF;
  IF p_date > app_today() THEN
    RAISE EXCEPTION 'A data de início não pode ser futura.' USING ERRCODE = 'P0001';
  END IF;
  SELECT start_date INTO v_old FROM employees WHERE id = p_employee;
  IF NOT FOUND THEN RAISE EXCEPTION 'Funcionário não encontrado.' USING ERRCODE = 'P0002'; END IF;
  IF v_old = p_date THEN RETURN; END IF;

  -- depois da nova data de início não pode haver nada lançado ANTES dela
  SELECT min(d) INTO v_first FROM (
    SELECT min(work_date) AS d FROM apontamentos WHERE employee_id = p_employee
    UNION ALL SELECT min(work_date) FROM absences WHERE employee_id = p_employee
    UNION ALL SELECT min(work_date) FROM idle_blocks WHERE employee_id = p_employee
    UNION ALL SELECT min(work_date) FROM employee_loans WHERE employee_id = p_employee
  ) x;
  IF v_first IS NOT NULL AND v_first < p_date THEN
    RAISE EXCEPTION 'Este funcionário já tem lançamento em %. A data de início não pode ser depois disso.', to_char(v_first, 'DD/MM/YYYY')
      USING ERRCODE = 'P0001';
  END IF;

  -- primeira participação em equipe (se houver) acompanha a nova data
  SELECT * INTO h FROM employee_team_history WHERE employee_id = p_employee ORDER BY lower(during) NULLS FIRST LIMIT 1;
  IF FOUND THEN
    IF NOT upper_inf(h.during) AND p_date >= upper(h.during) THEN
      RAISE EXCEPTION 'A data de início não pode ser depois da primeira troca de equipe (%).', to_char(upper(h.during), 'DD/MM/YYYY')
        USING ERRCODE = 'P0001';
    END IF;
    v_from := LEAST(p_date, COALESCE(lower(h.during), p_date));
    v_to := GREATEST(p_date, COALESCE(lower(h.during), p_date));
    v_lc := team_last_closed(h.team_id);
    IF v_lc IS NOT NULL AND v_lc >= v_from THEN
      RAISE EXCEPTION 'Não é possível: o dia % da equipe "%" já está fechado. Reabra o dia ou escolha uma data depois dele.',
        to_char(v_lc, 'DD/MM/YYYY'), (SELECT name FROM teams WHERE id = h.team_id) USING ERRCODE = 'P0001';
    END IF;
    UPDATE employee_team_history SET during = daterange(p_date, upper(h.during)) WHERE id = h.id;
    -- lançamentos que passaram a cair dentro da equipe ganham a equipe carimbada
    UPDATE apontamentos SET team_id = employee_team_on(employee_id, work_date) WHERE employee_id = p_employee AND work_date >= v_from AND work_date < v_to;
    UPDATE absences SET team_id = employee_team_on(employee_id, work_date) WHERE employee_id = p_employee AND work_date >= v_from AND work_date < v_to;
    UPDATE idle_blocks SET team_id = employee_team_on(employee_id, work_date) WHERE employee_id = p_employee AND work_date >= v_from AND work_date < v_to;
  END IF;

  UPDATE employees SET start_date = p_date WHERE id = p_employee;
END $$;
GRANT EXECUTE ON FUNCTION set_employee_start(uuid, date) TO authenticated;
