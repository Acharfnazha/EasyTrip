export const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function readText(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function readPositiveInt(value) {
  const text = readText(value);
  if (!/^[0-9]{1,9}$/.test(text)) return null;
  const number = Number(text);
  return number >= 1 ? number : null;
}

export function isoDate(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function today() {
  return isoDate(new Date());
}

export function isRealDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function hasErrors(errors) {
  return Object.keys(errors).length > 0;
}
