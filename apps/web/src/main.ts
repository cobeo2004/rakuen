const root = document.querySelector("#app");
if (!root) {
  throw new Error("missing #app");
}

const heading = document.createElement("h1");
heading.textContent = "Rakuen";

const text = document.createElement("p");
text.textContent =
  "Captain to worker yard. The dashboard for the task tree, transcripts, and evidence is still a design issue.";

root.append(heading, text);
