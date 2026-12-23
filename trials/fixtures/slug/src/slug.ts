// 글을 주소에 쓸 수 있는 짧은 이름으로 바꾼다.
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9가-힣\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "-");
}
