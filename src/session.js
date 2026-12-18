export function getAccessToken() {
  return localStorage.getItem('accessToken') || sessionStorage.getItem('session_accessToken');
}

export function getAuthorization(token) {
  const type =
    localStorage.getItem('tokenType') || sessionStorage.getItem('session_tokenType') || 'Bearer';
  return `${type} ${token}`;
}

export function getAuthorType() {
  return localStorage.getItem('chosenUserType') || 'User';
}

export function getJwtSubject(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).sub || '';
  } catch {
    return '';
  }
}
