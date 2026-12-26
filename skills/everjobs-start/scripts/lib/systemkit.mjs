// What a file in systems/ uses beside its own code. Apart from the folder's index, so no file there imports the loader that imports it.
// One company's subdomain: a single DNS label, nothing that could name another host.
export const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
export const plainHttps = (u) => u.protocol === 'https:' && !u.username && !u.password && !u.port && !u.hash;
export const checkToken = (re, token) => {
  if (!re.test(String(token || ''))) throw new Error('bad board token');
  return String(token);
};
