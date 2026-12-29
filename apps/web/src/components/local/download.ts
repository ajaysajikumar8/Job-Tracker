export const download = (name: string, contents: string) => {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // WebKit can still be reading it when `click` returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
