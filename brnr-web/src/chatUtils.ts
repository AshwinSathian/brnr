export function formatChatCode(id: string): string {
  return (id.toUpperCase().match(/.{1,4}/g) ?? [id.toUpperCase()]).join(" ");
}
