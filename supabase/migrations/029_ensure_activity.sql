-- Cria uma atividade vinda de um aparelho (possivelmente criada sem internet).
-- O id é gerado no aparelho. Se já existe atividade ATIVA com o mesmo nome (sem diferenciar
-- maiúsculas/espaços), reaproveita-a: devolve o id existente para o app trocar nos lançamentos pendentes.
CREATE OR REPLACE FUNCTION ensure_activity(p_id uuid, p_name text, p_qty_field_id uuid DEFAULT NULL, p_unit text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid;
  v_qty uuid;
  v_name text := btrim(regexp_replace(p_name, '\s+', ' ', 'g'));
BEGIN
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
  RETURN jsonb_build_object('activity_id', v_id, 'qty_field_id', v_qty, 'merged', v_id <> p_id);
END $$;

GRANT EXECUTE ON FUNCTION ensure_activity(uuid, text, uuid, text) TO authenticated;
