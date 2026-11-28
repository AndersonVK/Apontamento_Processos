// Regras de quem pode criar usuários e redefinir senhas (puras, testáveis).

export const ROLES = ['director', 'manager', 'leader', 'worker'] as const;

/** Diretor atribui qualquer perfil; Gerente só Líder e Operário; os demais, nenhum. */
export function canAssignRole(callerRole: string, role: string): boolean {
  if (!(ROLES as readonly string[]).includes(role)) return false;
  if (callerRole === 'director') return true;
  if (callerRole === 'manager') return role === 'leader' || role === 'worker';
  return false;
}

/** Sobre quem o chamador pode agir (redefinir senha): Gerente não mexe em Diretor/Gerente. */
export function canManageTarget(callerRole: string, targetRole: string): boolean {
  if (callerRole === 'director') return true;
  if (callerRole === 'manager') return targetRole === 'leader' || targetRole === 'worker';
  return false;
}

export function validEmail(email: unknown): email is string {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/** Devolve a mensagem de erro, ou null se a senha serve. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < 8) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (password.length > 72) return 'A senha pode ter no máximo 72 caracteres.';
  return null;
}

export function translateAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('already') || m.includes('registered') || m.includes('exists')) {
    return 'Já existe um usuário com este e-mail.';
  }
  if (m.includes('password')) return 'Senha recusada: ' + message;
  return message;
}
