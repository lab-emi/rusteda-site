export const docs = 'https://lab-emi.github.io/RustEDA/';
export const org = 'https://github.com/lab-emi';
const base = import.meta.env.BASE_URL.replace(/\/$/, '');
export const asset = (path: string) => `${base}/${path.replace(/^\//, '')}`;
