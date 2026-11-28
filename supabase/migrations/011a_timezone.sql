-- Fuso horário: o servidor roda em UTC; entre 21h e 00h (Brasília) a data do servidor já é "amanhã".
-- app_today() devolve a data em Brasília e é usada onde antes havia current_date.
CREATE OR REPLACE FUNCTION app_today() RETURNS date
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date;
$$;
GRANT EXECUTE ON FUNCTION app_today() TO authenticated;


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
      v_lc := team_last_closed(p_new_team);
      v_eff := CASE WHEN v_lc IS NULL THEN NULL ELSE v_lc + 1 END;  -- NULL = desde sempre
    ELSE
      v_eff := app_today();
    END IF;
  END IF;

  IF v_eff IS NOT NULL AND v_eff > app_today() THEN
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

CREATE OR REPLACE FUNCTION apply_team_schedule(
  p_team uuid, p_start time, p_end time, p_bs time, p_be time, p_eff date, p_who uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_eff date := p_eff; v_first boolean; v_lc date;
BEGIN
  SELECT NOT EXISTS (SELECT 1 FROM team_schedule_versions WHERE team_id = p_team) INTO v_first;
  IF v_first THEN
    v_eff := NULL;                                  -- primeira versão vale desde sempre
  ELSIF v_eff IS NULL THEN
    v_eff := app_today();
  END IF;
  IF v_eff IS NOT NULL AND v_eff > app_today() THEN
    RAISE EXCEPTION 'A data da mudança não pode ser futura.' USING ERRCODE = 'P0001';
  END IF;
  v_lc := team_last_closed(p_team);
  IF v_eff IS NOT NULL AND v_lc IS NOT NULL AND v_eff <= v_lc THEN
    RAISE EXCEPTION 'Não é possível alterar a jornada a partir de %: o dia % da equipe já está fechado. Reabra o dia ou escolha uma data posterior.',
      to_char(v_eff, 'DD/MM/YYYY'), to_char(v_lc, 'DD/MM/YYYY') USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM team_schedule_versions WHERE team_id = p_team AND valid_from IS NOT DISTINCT FROM v_eff;
  INSERT INTO team_schedule_versions (team_id, valid_from, shift_start, shift_end, break_start, break_end, created_by)
  VALUES (p_team, v_eff, p_start, p_end, p_bs, p_be, p_who);
END $$;

CREATE OR REPLACE FUNCTION apply_employee_schedule(
  p_employee uuid, p_custom boolean, p_start time, p_end time, p_bs time, p_be time, p_eff date, p_who uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_eff date := p_eff; v_first boolean; v_lc date; v_team uuid;
BEGIN
  SELECT NOT EXISTS (SELECT 1 FROM employee_schedule_versions WHERE employee_id = p_employee) INTO v_first;
  IF v_first AND NOT p_custom THEN RETURN; END IF;   -- nada a desfazer
  -- sem data informada: a primeira versão vale desde sempre (cadastro novo); com data, vale a data
  IF v_first AND p_eff IS NULL THEN
    v_eff := NULL;
  ELSIF v_eff IS NULL THEN
    v_eff := app_today();
  END IF;
  IF v_eff IS NOT NULL AND v_eff > app_today() THEN
    RAISE EXCEPTION 'A data da mudança não pode ser futura.' USING ERRCODE = 'P0001';
  END IF;
  v_team := employee_team_on(p_employee, COALESCE(v_eff, app_today()));
  v_lc := CASE WHEN v_team IS NULL THEN NULL ELSE team_last_closed(v_team) END;
  IF v_eff IS NOT NULL AND v_lc IS NOT NULL AND v_eff <= v_lc THEN
    RAISE EXCEPTION 'Não é possível alterar a jornada a partir de %: o dia % da equipe já está fechado. Reabra o dia ou escolha uma data posterior.',
      to_char(v_eff, 'DD/MM/YYYY'), to_char(v_lc, 'DD/MM/YYYY') USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM employee_schedule_versions WHERE employee_id = p_employee AND valid_from IS NOT DISTINCT FROM v_eff;
  INSERT INTO employee_schedule_versions (employee_id, valid_from, custom, shift_start, shift_end, break_start, break_end, created_by)
  VALUES (p_employee, v_eff, p_custom,
          CASE WHEN p_custom THEN p_start END, CASE WHEN p_custom THEN p_end END,
          CASE WHEN p_custom THEN p_bs END, CASE WHEN p_custom THEN p_be END, p_who);
END $$;

ALTER TABLE apontamentos ALTER COLUMN work_date SET DEFAULT app_today();
