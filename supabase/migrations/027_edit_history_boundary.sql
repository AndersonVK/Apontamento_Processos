-- Corrigir o histórico de equipes: mover a data de um limite entre períodos.
--   p_which = 'to'   : fim (exclusivo) do período = data de desativação ou de troca de equipe.
--   p_which = 'from' : início do período = data de reativação ou de troca de equipe.
-- Troca de equipe (períodos colados): move o limite dos dois lados. Desativação/reativação: só o período.
-- Só gerente/diretor. Não mexe em dias fechados; não deixa o funcionário sem equipe em dias com lançamentos.
CREATE OR REPLACE FUNCTION edit_history_boundary(p_history uuid, p_which text, p_date date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r employee_team_history%ROWTYPE;
  n employee_team_history%ROWTYPE;
  o employee_team_history%ROWTYPE;
  v_old date; v_lo date; v_hi date; v_last date; v_t uuid; v_adj boolean; v_other boolean;
BEGIN
  IF COALESCE(my_role(), '') NOT IN ('director', 'manager') THEN
    RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501';
  END IF;
  IF p_which NOT IN ('from', 'to') THEN RAISE EXCEPTION 'Limite inválido.' USING ERRCODE = '22023'; END IF;
  IF p_date IS NULL OR p_date > app_today() THEN
    RAISE EXCEPTION 'A data não pode ser futura.' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO r FROM employee_team_history WHERE id = p_history;
  IF NOT FOUND THEN RAISE EXCEPTION 'Período não encontrado.' USING ERRCODE = 'P0002'; END IF;

  IF p_which = 'to' THEN
    IF upper(r.during) IS NULL THEN
      RAISE EXCEPTION 'Este período está em aberto. Para encerrá-lo use Desativar ou Trocar de equipe.' USING ERRCODE = 'P0001';
    END IF;
    v_old := upper(r.during);
    SELECT * INTO n FROM employee_team_history WHERE employee_id = r.employee_id AND lower(during) = v_old AND id <> r.id;
    v_adj := FOUND;
    IF lower(r.during) IS NOT NULL AND p_date <= lower(r.during) THEN
      RAISE EXCEPTION 'O fim precisa ficar depois do início do período (%).', to_char(lower(r.during), 'DD/MM/YYYY') USING ERRCODE = 'P0001';
    END IF;
    IF v_adj THEN
      IF upper(n.during) IS NOT NULL AND p_date >= upper(n.during) THEN
        RAISE EXCEPTION 'A troca precisa ficar antes do fim do período seguinte (%).', to_char(upper(n.during), 'DD/MM/YYYY') USING ERRCODE = 'P0001';
      END IF;
    ELSE
      SELECT * INTO o FROM employee_team_history WHERE employee_id = r.employee_id AND lower(during) > v_old ORDER BY lower(during) LIMIT 1;
      IF FOUND AND p_date > lower(o.during) THEN
        RAISE EXCEPTION 'A data não pode passar de %, quando o funcionário voltou.', to_char(lower(o.during), 'DD/MM/YYYY') USING ERRCODE = 'P0001';
      END IF;
    END IF;
  ELSE
    IF lower(r.during) IS NULL THEN
      RAISE EXCEPTION 'Este período vale desde o início; para mudar use "Data de início".' USING ERRCODE = 'P0001';
    END IF;
    v_old := lower(r.during);
    SELECT * INTO n FROM employee_team_history WHERE employee_id = r.employee_id AND upper(during) = v_old AND id <> r.id;
    v_adj := FOUND;
    IF NOT v_adj AND NOT EXISTS (SELECT 1 FROM employee_team_history WHERE employee_id = r.employee_id AND upper(during) IS NOT NULL AND upper(during) < v_old) THEN
      RAISE EXCEPTION 'É o primeiro período do funcionário: para mudar o início use "Data de início".' USING ERRCODE = 'P0001';
    END IF;
    IF upper(r.during) IS NOT NULL AND p_date >= upper(r.during) THEN
      RAISE EXCEPTION 'O início precisa ficar antes do fim do período (%).', to_char(upper(r.during), 'DD/MM/YYYY') USING ERRCODE = 'P0001';
    END IF;
    IF v_adj THEN
      IF lower(n.during) IS NOT NULL AND p_date <= lower(n.during) THEN
        RAISE EXCEPTION 'A troca precisa ficar depois do início do período anterior (%).', to_char(lower(n.during), 'DD/MM/YYYY') USING ERRCODE = 'P0001';
      END IF;
    ELSE
      SELECT * INTO o FROM employee_team_history WHERE employee_id = r.employee_id AND upper(during) < v_old ORDER BY upper(during) DESC LIMIT 1;
      IF FOUND AND p_date < upper(o.during) THEN
        RAISE EXCEPTION 'A data não pode ser antes de %, quando o funcionário saiu.', to_char(upper(o.during), 'DD/MM/YYYY') USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  IF p_date = v_old THEN RETURN; END IF;
  v_lo := LEAST(v_old, p_date);
  v_hi := GREATEST(v_old, p_date);

  -- dias fechados das equipes envolvidas não são reescritos
  FOR v_t IN SELECT DISTINCT t FROM (SELECT r.team_id AS t UNION ALL SELECT n.team_id WHERE v_adj) x LOOP
    v_last := team_last_closed(v_t);
    IF v_last IS NOT NULL AND v_last >= v_lo THEN
      RAISE EXCEPTION 'Não é possível: o dia % da equipe "%" já está fechado. Reabra o dia ou escolha uma data posterior a ele.',
        to_char(v_last, 'DD/MM/YYYY'), (SELECT name FROM teams WHERE id = v_t) USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  -- encurtar um período sem troca de equipe deixa dias sem equipe: não pode haver lançamentos neles
  IF NOT v_adj AND ((p_which = 'to' AND p_date < v_old) OR (p_which = 'from' AND p_date > v_old)) THEN
    v_other := EXISTS (SELECT 1 FROM apontamentos WHERE employee_id = r.employee_id AND work_date >= v_lo AND work_date < v_hi)
            OR EXISTS (SELECT 1 FROM absences WHERE employee_id = r.employee_id AND work_date >= v_lo AND work_date < v_hi)
            OR EXISTS (SELECT 1 FROM idle_blocks WHERE employee_id = r.employee_id AND work_date >= v_lo AND work_date < v_hi);
    IF v_other THEN
      RAISE EXCEPTION 'Existem lançamentos ou faltas deste funcionário entre % e %. Corrija ou apague esses lançamentos antes de mudar a data.',
        to_char(v_lo, 'DD/MM/YYYY'), to_char(v_hi - 1, 'DD/MM/YYYY') USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- grava (a ordem evita sobreposição momentânea entre os períodos)
  IF p_which = 'to' THEN
    IF v_adj AND p_date > v_old THEN
      UPDATE employee_team_history SET during = daterange(p_date, upper(during)) WHERE id = n.id;
      UPDATE employee_team_history SET during = daterange(lower(during), p_date) WHERE id = r.id;
    ELSE
      UPDATE employee_team_history SET during = daterange(lower(during), p_date) WHERE id = r.id;
      IF v_adj THEN UPDATE employee_team_history SET during = daterange(p_date, upper(during)) WHERE id = n.id; END IF;
    END IF;
  ELSE
    IF v_adj AND p_date < v_old THEN
      UPDATE employee_team_history SET during = daterange(lower(during), p_date) WHERE id = n.id;
      UPDATE employee_team_history SET during = daterange(p_date, upper(during)) WHERE id = r.id;
    ELSE
      UPDATE employee_team_history SET during = daterange(p_date, upper(during)) WHERE id = r.id;
      IF v_adj THEN UPDATE employee_team_history SET during = daterange(lower(during), p_date) WHERE id = n.id; END IF;
    END IF;
  END IF;

  -- reajusta a equipe carimbada nos lançamentos dos dias que mudaram de lado
  UPDATE apontamentos SET team_id = employee_team_on(employee_id, work_date)
   WHERE employee_id = r.employee_id AND work_date >= v_lo AND work_date < v_hi;
  UPDATE absences SET team_id = employee_team_on(employee_id, work_date)
   WHERE employee_id = r.employee_id AND work_date >= v_lo AND work_date < v_hi;
  UPDATE idle_blocks SET team_id = employee_team_on(employee_id, work_date)
   WHERE employee_id = r.employee_id AND work_date >= v_lo AND work_date < v_hi;
END $$;
REVOKE EXECUTE ON FUNCTION edit_history_boundary(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION edit_history_boundary(uuid, text, date) TO authenticated;
