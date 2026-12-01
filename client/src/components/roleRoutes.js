export function roleHomePath(role) {
  if (role === 'ADMIN') return '/admin';
  if (role === 'HEAD_OFFICE') return '/head-office';
  return '/engineer';
}
