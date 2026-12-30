let query = {};
async function recall(next) {
  const content = await tool("recall", next);
  query = next;
  show(content);
}
const check = () => tool("recall", query);
function show(content) {
  const q = input("Search personal memory", query.query ?? "");
  const search = () => recall({ query: q.value });
  q.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) run(search);
  };
  const fact = draft("Fact to remember");
  const save = button(
    "Remember",
    async () => {
      if (!fact.value.trim()) return;
      const text = fact.value.trim();
      const result = await change("remember", { text }, check);
      dirty = false;
      await recall({ query: text });
      say(result);
    },
    "main",
  );
  const actions = node("div", null, "links");
  if (writable && query.id?.startsWith("f_")) {
    const remove = button("Forget", () => {
      actions.replaceChildren(
        button("Confirm forget", async () => {
          await change("forget", { id: query.id }, check);
          await recall({});
          say("Forgotten. Permanent erasure is available in the Memory dashboard.");
        }),
        button("Cancel", () => show(content)),
      );
    });
    actions.append(remove);
  }
  draw(
    row(q, button("Recall", search)),
    ...(writable ? [row(fact, save)] : []),
    actions,
    answer(content.replace(/\[(f_[a-z0-9]+)\]/g, "$1"), /\bf_[a-z0-9]+\b/g, (id) => [
      link("Review", id, () => recall({ id })),
    ]),
    node(
      "small",
      "Only save a fact you want to share with your own authorized connections. Manage confirmations and erasure in your Memory dashboard.",
    ),
  );
  say("Personal memory · Shared workspace search excludes these results.");
}
boot(
  (content) => {
    query = args;
    show(content);
  },
  () => recall(query),
  () => show(""),
);
