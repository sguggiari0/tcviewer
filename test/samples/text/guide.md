# Field Guide

A short document that exercises the **Markdown preview**: headings, lists, tables,
code, quotes, images and _inline_ formatting such as `code spans` and ~~strikethrough~~.

![logo](img/logo.svg)

## Contents

- [Getting started](#getting-started)
- [Reference table](#reference-table)
- [Code](#code)

## Getting started

1. Install the plugin
2. Press <kbd>Ctrl</kbd>+<kbd>Q</kbd> on a file
3. Toggle between **Preview** and **Raw** in the status bar

> **Note**
> Quotes can span several lines and contain *other* formatting,
> including [links](https://www.ghisler.com/).

Task list:

- [x] Syntax highlighting
- [x] Markdown preview
- [ ] World domination

## Reference table

| Key        | Action               | Notes             |
|------------|----------------------|------------------:|
| `Ctrl+R`   | Toggle raw view      | per file type     |
| `Ctrl+F`   | Find                 |                   |
| `Ctrl+Wheel` | Change font size   | remembered        |

## Code

```python
def fib(n: int) -> int:
    """Return the n-th Fibonacci number."""
    a, b = 0, 1
    for _ in range(n):
        a, b = b, a + b
    return a
```

```lua
local function greet(name)
    print(("Hello, %s!"):format(name))
end
```

```
plain block without a language
```

---

Inline HTML is allowed but sanitized: <span style="color: #a6e22e">green text</span>,
<script>document.title = 'SCRIPT RAN'</script>and the script next to it must not run.
<img src="x" onerror="document.title = 'HANDLER RAN'" width="1" height="1">

Tags that are opened and never closed are shown as the text they are, and what follows them
stays where it is: the <title> of a page, an Array<S> of things, a placeholder like <file>.

<!-- a comment that never ends does not take the rest of the file with it

The last line of the guide.
