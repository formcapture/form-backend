export const mkdir = vi.fn();
export const readdir = vi.fn();
export const stat = vi.fn();
export const unlink = vi.fn();
export const writeFile = vi.fn();
export const readFile = vi.fn();

export default {
  mkdir,
  readdir,
  readFile,
  stat,
  unlink,
  writeFile
};
