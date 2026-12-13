import React, { ReactNode } from 'react';
import { View } from 'react-native';
import { ActivityField } from '../../types';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { sanitizeNumberInput, finalizeNumber, displayNumber } from '../../lib/numbers';

interface DynamicFieldsProps {
  fields: ActivityField[];
  values: Record<string, string>;
  onChange: (fieldId: string, value: string) => void;
  errors?: Record<string, string>;
  /** Conteúdo colocado logo abaixo do campo `afterFieldId` (ou no início, se esse campo estiver oculto). */
  extra?: ReactNode;
  afterFieldId?: string;
}

export function DynamicFields({ fields, values, onChange, errors = {}, extra, afterFieldId }: DynamicFieldsProps) {
  return (
    <View style={{ gap: 16 }}>
      {extra && !fields.some((f) => f.id === afterFieldId) ? extra : null}
      {fields.map((field) => {
        const val = values[field.id] ?? '';
        const err = errors[field.id];

        const wrap = (el: React.ReactElement) => (
          <React.Fragment key={field.id}>
            {el}
            {extra && field.id === afterFieldId ? extra : null}
          </React.Fragment>
        );

        if (field.field_type === 'select') {
          const options = (field.options ?? []).map((o) => ({
            label: o.label,
            value: o.value,
          }));
          return wrap(
            <Select
              label={field.name}
              options={options}
              value={val}
              onChange={(v) => onChange(field.id, v)}
              error={err}
              required={field.required}
            />
          );
        }

        return wrap(
          <Input
            label={field.unit ? `${field.name} (${field.unit})` : field.name}
            value={displayNumber(val)}
            onChangeText={(v) => onChange(field.id, sanitizeNumberInput(v))}
            onBlur={() => onChange(field.id, finalizeNumber(val))}
            keyboardType="decimal-pad"
            inputMode="decimal"
            placeholder={field.unit ? `Ex: 40` : '0'}
            error={err}
            required={field.required}
          />
        );
      })}
    </View>
  );
}
