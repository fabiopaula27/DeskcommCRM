/**
 * Quem a Home cumprimenta: a PESSOA logada, não a organização — cada atendente
 * vê o próprio nome. O nome vem de Perfil › Nome completo; sem ele, a parte do
 * e-mail antes do @, para a saudação nunca ficar vazia.
 */
export function nomeDaSaudacao(user: { full_name: string | null; email: string }): string {
  return user.full_name?.trim() || user.email.split("@")[0] || user.email;
}
