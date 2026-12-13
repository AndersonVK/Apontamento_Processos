-- ensure_activity: se a atividade já existe SEM "Quantidade" e a nova foi criada COM quantidade,
-- a existente ganha o campo. Antes, os lançamentos antigos dela são marcados "pagar por hora"
-- (para continuarem pagos como sempre foram; só os novos passam a valer por quantidade).
-- SECURITY DEFINER: a marca nos antigos precisa valer também em dias fechados e de outros líderes.
CREATE OR REPLACE FUNCTION ensure_activity(p_id uuid, p_name text, p_qty_field_id uuid DEFAULT NULL, p_unit text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_qty uuid;
  v_added boolean := false;
  v_name text := btrim(regexp_replace(p_name, '\s+', ' ', 'g'));
BEGIN
  IF my_role() NOT IN ('director', 'manager', 'leader') THEN
    RAISE EXCEPTION 'Sem permissão para criar atividades' USING ERRCODE = '42501';
  END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Nome da atividade vazio' USING ERRCODE = '22023'; END IF;

  SELECT id INTO v_id FROM activities
   WHERE lower(btrim(name)) = lower(v_name) AND active IS NOT FALSE
   ORDER BY (id = p_id) DESC, created_at LIMIT 1;

  IF v_id IS NULL THEN
    INSERT INTO activities(id, name) VALUES (p_id, v_name) RETURNING id INTO v_id;
    IF p_qty_field_id IS NOT NULL THEN
      INSERT INTO activity_fields(id, activity_id, name, field_type, unit, required, sort_order)
      VALUES (p_qty_field_id, v_id, 'Quantidade', 'number', NULLIF(btrim(p_unit), ''), true, 0);
    END IF;
  END IF;

  SELECT id INTO v_qty FROM activity_fields WHERE activity_id = v_id AND name = 'Quantidade' LIMIT 1;

  IF v_qty IS NULL AND p_qty_field_id IS NOT NULL AND v_id <> p_id THEN
    -- 1) antigos continuam por hora (feito ANTES de existir o campo, para o preço não ser recalculado)
    UPDATE apontamentos SET no_quantity = true WHERE activity_id = v_id AND no_quantity IS NOT TRUE;
    -- 2) a atividade passa a ter o campo
    INSERT INTO activity_fields(id, activity_id, name, field_type, unit, required, sort_order)
    VALUES (p_qty_field_id, v_id, 'Quantidade', 'number', NULLIF(btrim(p_unit), ''), true, 0);
    v_qty := p_qty_field_id;
    v_added := true;
  END IF;

  RETURN jsonb_build_object('activity_id', v_id, 'qty_field_id', v_qty, 'merged', v_id <> p_id, 'field_added', v_added);
END $$;

GRANT EXECUTE ON FUNCTION ensure_activity(uuid, text, uuid, text) TO authenticated;
