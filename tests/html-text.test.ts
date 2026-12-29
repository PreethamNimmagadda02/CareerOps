import { describe, expect, it } from "vitest";

import { decodeEntities, htmlToText } from "../src/lib/html-text.js";

describe("decodeEntities", () => {
  it("decodes named and numbered references", () => {
    expect(decodeEntities("R&amp;D &lt;b&gt; &quot;x&quot; &#39;y&#39; &#x2014; &#8364;10")).toBe(
      "R&D <b> \"x\" 'y' — €10",
    );
    expect(decodeEntities("caf&#233;&nbsp;au lait &hellip; 5&ndash;7 yrs &rsquo;til")).toBe(
      "café au lait … 5–7 yrs ’til",
    );
  });

  it("decodes once, so text that was escaped twice keeps one layer", () => {
    expect(decodeEntities("&amp;lt;p&amp;gt;")).toBe("&lt;p&gt;");
  });

  it("leaves what it doesn't know as written", () => {
    expect(decodeEntities("AT&T &unknownname; &; &#; &#0; &#xD800; &#99999999;")).toBe(
      "AT&T &unknownname; &; &#; &#0; &#xD800; &#99999999;",
    );
  });
});

describe("htmlToText", () => {
  it("gives a line per paragraph, heading and list item", () => {
    const html =
      "<h2>About the role</h2><p>You will build <strong>payment</strong> services.</p>" +
      "<ul><li>Go</li><li>Postgres &amp; Kafka</li></ul><p>Remote<br>Full-time</p>";
    expect(htmlToText(html)).toBe(
      "About the role\nYou will build payment services.\n\n- Go\n- Postgres & Kafka\nRemote\nFull-time",
    );
  });

  it("drops scripts, styles and comments with what is inside them", () => {
    const html =
      "<style>p { color: red }</style><p>Kept</p><script>alert('gone')</script><!-- note --><p>Too</p>";
    expect(htmlToText(html)).toBe("Kept\nToo");
  });

  it("collapses blank space and keeps no tag", () => {
    const text = htmlToText(
      '<div class="a">  One\t two  </div>\n\n\n\n<div><span>Three</span></div>',
    );
    expect(text).toBe("One two\n\nThree");
    expect(text).not.toMatch(/[<>]/);
  });

  it("is empty for markup with no text", () => {
    expect(htmlToText("<div><br/></div>")).toBe("");
    expect(htmlToText("")).toBe("");
  });

  it("leaves text a reference decodes to as text, not markup", () => {
    // A description that shows code: "&lt;div&gt;" is the reader's "<div>", and stays.
    expect(htmlToText("<p>Write a &lt;div&gt; by hand</p>")).toBe("Write a <div> by hand");
  });
});
