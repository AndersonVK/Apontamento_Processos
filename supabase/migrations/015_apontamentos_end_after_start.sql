-- Término depois do início (a virada da meia-noite é dividida no app em dois registros: ...–24:00 e 00:00–...).
ALTER TABLE apontamentos ADD CONSTRAINT apontamentos_end_after_start CHECK (end_time > start_time);
