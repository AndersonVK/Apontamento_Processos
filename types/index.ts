export type UserRole = 'director' | 'manager' | 'leader' | 'worker';

export interface Profile {
  id: string;
  user_id: string;
  name: string;
  role: UserRole;
  team_id: string | null;
  created_at: string;
}

export interface Team {
  id: string;
  name: string;
  leader_id: string | null;
  created_at: string;
  shift_start?: string;
  shift_end?: string;
  break_start?: string | null;
  break_end?: string | null;
}

export interface Employee {
  id: string;
  name: string;
  registration: string | null;
  team_id: string | null;
  active: boolean;
  created_at: string;
  team?: Team;
  cpf?: string | null;
  start_date?: string;
  no_tracking?: boolean;
  custom_schedule?: boolean;
  shift_start?: string | null;
  shift_end?: string | null;
  break_start?: string | null;
  break_end?: string | null;
}

export type FieldType = 'number' | 'select';

export interface ActivityField {
  id: string;
  activity_id: string;
  name: string;
  field_type: FieldType;
  unit: string | null;
  required: boolean;
  sort_order: number;
  options?: ActivityFieldOption[];
}

export interface ActivityFieldOption {
  id: string;
  field_id: string;
  label: string;
  value: string;
  sort_order: number;
}

export interface Activity {
  id: string;
  name: string;
  active: boolean;
  created_at: string;
  fields?: ActivityField[];
}

export interface ApontamentoFieldValue {
  id?: string;
  apontamento_id?: string;
  field_id: string;
  value: string;
  field?: ActivityField;
}

export interface Project {
  id: string;
  name: string;
  active: boolean;
  created_at?: string;
}

export interface Apontamento {
  id: string;
  local_id: string | null;
  employee_id: string;
  activity_id: string;
  project_id: string;
  project?: Project;
  leader_id: string;
  work_date: string;
  start_time: string;
  /** null = em andamento (ainda sem horário final) */
  end_time: string | null;
  notes: string | null;
  no_quantity?: boolean;
  /** só nos lançamentos da chamada do dia: atividade com quantidade e nada informado ainda */
  missing_qty?: boolean;
  synced: boolean;
  rejected?: boolean;
  sync_error?: string | null;
  created_at: string;
  updated_at: string;
  employee?: Employee;
  activity?: Activity;
  leader?: Profile;
  field_values?: ApontamentoFieldValue[];
}

export interface ApontamentoFormData {
  employee_id: string;
  activity_id: string;
  project_id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  notes: string;
  field_values: Record<string, string>;
  /** Sem quantidade: pago por hora */
  no_quantity?: boolean;
}

/** Dados de exibição guardados junto do registro offline (para listar sem internet). */
export interface OfflineMeta {
  /** atividade com quantidade, mas a quantidade ficou para depois */
  pending_qty?: boolean;
  employee_name: string;
  activity_name: string;
  project_name: string;
  fields: { field_id: string; name: string; value: string; unit: string | null; field_type: FieldType }[];
  no_quantity?: boolean;
}

export type AbsenceReason = 'atestado' | 'sem_justificativa' | 'outro';
export type IdleReason = 'parado' | 'deslocamento' | 'chegou_atrasado' | 'saiu_mais_cedo' | 'outro';

export interface Absence {
  id?: string;
  employee_id: string;
  work_date: string;
  reason_type: AbsenceReason;
  note: string | null;
  created_by?: string | null;
}

export interface IdleBlock {
  id: string;
  employee_id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  reason_type: IdleReason;
  note: string | null;
  created_by?: string | null;
}

export interface TeamDay {
  team_id: string;
  work_date: string;
  no_work: boolean;
  reason: string | null;
  custom_schedule: boolean;
  shift_start: string | null;
  shift_end: string | null;
  break_start: string | null;
  break_end: string | null;
  closed_at: string | null;
  closed_by: string | null;
  reopened_reason?: string | null;
}

export interface Loan {
  id: string;
  employee_id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  from_team_id: string | null;
  to_team_id: string;
  created_by?: string | null;
}
