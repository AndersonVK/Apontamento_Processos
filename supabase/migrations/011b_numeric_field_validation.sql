-- Campos numéricos só aceitam números (ex.: 40 ou 40,5), mesmo vindo de fora do app.
CREATE OR REPLACE FUNCTION validate_field_value() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_type text; v_name text;
BEGIN
  SELECT field_type, name INTO v_type, v_name FROM activity_fields WHERE id = NEW.field_id;
  IF v_type = 'number' AND NEW.value !~ '^-?[0-9]+([.,][0-9]+)?$' THEN
    RAISE EXCEPTION 'O campo "%" aceita apenas números (ex.: 40 ou 40,5). Valor recebido: "%".', v_name, NEW.value
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION validate_field_value() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_validate_field_value') THEN
    CREATE TRIGGER trg_validate_field_value
      BEFORE INSERT OR UPDATE OF value, field_id ON apontamento_field_values
      FOR EACH ROW EXECUTE FUNCTION validate_field_value();
  END IF;
END $$;
