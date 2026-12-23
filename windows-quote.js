// Quoting for command lines on Windows: plain text in, plain text out.
// main.js loads this file after its reloader line: a change here needs an app restart.

/** One command line from argv, by the rules a Windows program reads its arguments with. */
function windowsCommandLine(argv) {
  return argv.map((arg) => {
    const s = String(arg);
    let out = '"';
    let slashes = 0;
    for (const ch of s) {
      if (ch === '\\') {
        slashes++;
        continue;
      }
      if (ch === '"') {
        out += '\\'.repeat(slashes * 2 + 1) + '"';
      } else {
        out += '\\'.repeat(slashes) + ch;
      }
      slashes = 0;
    }
    return out + '\\'.repeat(slashes * 2) + '"';
  }).join(' ');
}

/**
 * ^ before everything cmd.exe gives a meaning to, the quotes included. With
 * every quote escaped cmd is never "inside quotes", where it would hand the ^
 * on to the program. The character after a % gets one too: cmd fills in %NAME%
 * before it takes any ^ away, and no variable has a ^ at the front of its name.
 */
function caretEscape(text) {
  let out = '';
  let afterPercent = false;
  for (const ch of text) {
    out += (afterPercent || '%()!^"<>&|'.includes(ch) ? '^' : '') + ch;
    afterPercent = ch === '%';
  }
  return out;
}

/**
 * One argument in a cmd.exe command.
 *
 * batch: the program is a .cmd or .bat, which cmd reads a second time (%* in
 * its own lines). An argument without a quote in it is safe there inside its
 * own two quotes; one with a quote needs the second layer of ^.
 *
 * A command ends at its first line break in cmd, whatever stands before it, so
 * a line break becomes a space: else the rest of the text and every argument
 * after it would be lost.
 */
function quoteCmdArg(value, { batch = false } = {}) {
  const text = String(value).replace(/\r\n|\r|\n/g, ' ');
  const once = caretEscape(windowsCommandLine([text]));
  return batch && text.includes('"') ? caretEscape(once) : once;
}

/**
 * The program at the start of a cmd.exe command. Real quotes, not escaped ones:
 * with those the program would end at the first space. A plain name stays bare,
 * because a .cmd found on PATH through a quoted name gets a wrong %~dp0, and
 * npm.cmd looks for its own files there.
 */
function quoteCmdProgram(value) {
  const text = String(value);
  return /^[\w.:\\-]+$/.test(text) ? text : '"' + text + '"';
}

/**
 * The arguments of cmd.exe that run one command, as one string. An array would
 * be quoted once more on the way (\" for "), and cmd does not undo that. With
 * /s cmd takes off exactly the outer two quotes and leaves the rest alone.
 */
function cmdCommandLine(command) {
  return '/s /c "' + command + '"';
}

// The condition of an if, up to the command it guards.
const CMD_WORD = '(?:"[^"]*"|[^\\s"=])+';
const CMD_IF = new RegExp('^if\\s+(?:/i\\s+)?(?:not\\s+)?(?:(?:exist|defined|errorlevel|cmdextversion)\\s+' + CMD_WORD
  + '|' + CMD_WORD + '\\s*==\\s*' + CMD_WORD + '|' + CMD_WORD + '\\s+(?:equ|neq|lss|leq|gtr|geq)\\s+' + CMD_WORD + ')\\s+', 'i');

/**
 * The name of the program that gets what is written behind a cmd.exe command:
 * npx for "set A=1 && npx x --". That is the first word after the last & or |,
 * a leading @, ( or if left out. Empty when the text names none yet.
 */
function cmdProgram(text) {
  let from = 0;
  for (const part of text.matchAll(/\^.|"[^"]*"?|[<>]&|([&|])/gs)) {
    if (part[1]) from = part.index + 1;
  }
  let rest = text.slice(from);
  for (let before = null; before !== rest;) {
    before = rest;
    rest = rest.replace(/^[\s,;=@(]+/, '').replace(CMD_IF, '');
  }
  const [word] = /^(?:\^.|"[^"]*"?|[^\s,;=<>"^])*/s.exec(rest);
  return word.replace(/"([^"]*)"?|\^(.)/gs, '$1$2');
}

/**
 * The same for a PowerShell command: the program that gets what is written
 * behind it. Empty when the text is over with its last word ("$env:A=1;"), null
 * when the program is not written there as a plain name or path.
 */
function powerShellProgram(text) {
  let from = 0;
  for (const part of text.matchAll(/'[^']*'?|"[^"]*"?|`.|(&&?|[;|{(\n])/gs)) {
    // A single & before a program calls it, one behind a command ends that.
    if (part[1] && (part[1] !== '&' || /[^\s=]\s*$/.test(text.slice(from, part.index)))) from = part.index + part[0].length;
  }
  const rest = text.slice(from).trim().replace(/^\$[\w:]+\s*=\s*/, '').replace(/^[&.]\s*(?=['"\w$])/, '');
  if (!rest) return '';
  if (rest === '&') return null; // calls whatever is written next
  const [, single, double, bare] = /^(?:'([^']*)'|"([^"$`]*)"|([^\s'"$`@]+))(?=\s|$)/.exec(rest) || [];
  return single ?? double ?? bare ?? null;
}

/**
 * One argument as Windows PowerShell 5.1 has to be given it for a program. It
 * puts quotes around one with a blank in it, and leaves those inside as they
 * are. One that has its own quotes goes on unchanged, but only where the number
 * of quotes before each blank is odd: so a quote inside is "" and not \".
 */
function powerShell51Arg(value) {
  if (value !== '' && !value.includes('"') && !/\s.*\\$/s.test(value)) return value;
  return '"' + value.replace(/(\\*)"/g, '$1$1""').replace(/\\+$/, '$&$&') + '"';
}

// A line of the .cmd that npm writes for a program, without its last one.
const SHIM_LINE = /^(?:@echo off|goto start|:find_dp0|set dp0=%~dp0|exit \/b|:start|setlocal|call :find_dp0|if exist "%dp0%\\node\.exe" \(|set "_prog=%dp0%\\node\.exe"|\) else \(|set "_prog=node"|set pathext=%pathext:;\.js;=;%|\)|)$/i;
const SHIM_START = /^(?:endlocal & goto #_undefined_# 2>nul \|\| title %comspec% & )?(?:("%_prog%")((?: +--[\w-]+(?:=[\w.-]+)?)*) +)?"%(?:~dp0|dp0%)\\?([^"%]+)" +%\*$/i;

/**
 * What the .cmd that npm writes for a program starts: { node, options, script },
 * or null for any other .cmd. node: whether node runs the script, with these
 * options, or the script is a program itself. script is relative to the .cmd.
 */
function npmShim(text) {
  const lines = String(text).split(/\r?\n/).map((line) => line.trim());
  while (lines.length && !lines.at(-1)) lines.pop();
  const start = SHIM_START.exec(lines.pop() || '');
  if (!start || !lines.every((line) => SHIM_LINE.test(line))) return null;
  const [, node, options, script] = start;
  if (!node && !/\.exe$/i.test(script)) return null;
  return { node: !!node, options: (options || '').split(' ').filter(Boolean), script };
}

module.exports = { windowsCommandLine, quoteCmdArg, quoteCmdProgram, cmdCommandLine, cmdProgram, powerShellProgram, powerShell51Arg, npmShim };
