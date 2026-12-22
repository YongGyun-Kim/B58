// 글을 주소에 쓸 수 있는 짧은 이름으로 바꾼다.
// maxLength를 넘는 결과는 단어 중간이 아니라 하이픈 앞에서 자른다.
export function slugify(
  text: string,
  options: { maxLength?: number } = {},
): string {
  const { maxLength } = options;
  if (
    maxLength !== undefined &&
    (!Number.isInteger(maxLength) || maxLength < 1)
  ) {
    throw new RangeError("maxLength는 1 이상의 정수여야 해요.");
  }

  const slug = text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9가-힣\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "-");

  if (maxLength === undefined || slug.length <= maxLength) return slug;

  // maxLength 위치의 하이픈까지 찾아야 거기서 끝나는 단어가 남는다.
  const end = slug.lastIndexOf("-", maxLength);
  // 하이픈이 없으면 첫 단어가 maxLength보다 길다.
  return end === -1 ? "" : slug.slice(0, end);
}
