// D:\librechat-qa\p3\wrapper.js
// The system message LibreChat v0.8.9 builds around retrieved file text (file_search / RAG).
// Template copied from notes\probe-system-message.txt (captured 2026-12-20 on lc089, one file, text/plain).
// Only the file name and the retrieved text are filled in. Whitespace is part of the capture.
const LINES = [
  "- Note: Use the file_search tool to find relevant information within:",
  "\t- @@F@@ (just attached by user)",
  "The user has attached a file to the conversation:",
  "        ",
  "              <file>",
  "                <filename>@@F@@</filename>",
  "                <type>text/plain</type>",
  "              </file>",
  "",
  "        A semantic search was executed with the user's message as the query, retrieving the following context inside <context></context> XML tags.",
  "",
  "        <context>",
  "          <file>",
  "            <filename>@@F@@</filename>",
  "            <context>",
  "            <contextItem>",
  "              <![CDATA[@@D@@]]>",
  "            </contextItem>",
  "            </context>",
  "          </file>",
  "        </context>",
  "",
  "        Use the context as your learned knowledge to better answer the user.",
  "",
  "In your response, remember to follow these guidelines:",
  "- If you don't know the answer, simply say that you don't know.",
  "- If you are unsure how to answer, ask for clarification.",
  "- Avoid mentioning that you obtained the information from the context."
];

const TEMPLATE = LINES.join('\n');

// filename and text go in exactly once each position, as in the capture
function wrapDoc(text, filename = 'probe-doc.txt') {
  return TEMPLATE.split('@@F@@').join(filename).replace('@@D@@', () => text);
}

module.exports = { wrapDoc };
