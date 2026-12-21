import remarkMath from "remark-math";
import type { Processor } from "unified";

interface MicromarkToken {
  type: string;
  start: unknown;
  end: unknown;
}

type MicromarkEvent = ["enter" | "exit", MicromarkToken, unknown];

interface MicromarkEffects {
  enter: (type: string) => MicromarkToken;
  exit: (type: string) => MicromarkToken;
  consume: (code: number | null) => void;
}

type MicromarkState = (code: number | null) => MicromarkState | undefined;

interface MicromarkTokenizeContext {
  events: MicromarkEvent[];
}

function isLineEndingCode(code: number | null): boolean {
  return (
    code === -5 || code === -4 || code === -3 || code === 10 || code === 13
  );
}

// Pandoc & GitHub single-dollar inline math rules:
// 1. Opening `$` must not be followed by space, tab, newline, or EOF.
// 2. Single-dollar `$...$` must remain on a single line and contain non-space content.
// 3. Closing `$` must not be preceded by space/tab and must not be followed by an ASCII digit (0-9),
//    so currency expressions like `$10 and $20` or `$5-$10` stay plain text.
function createPandocMathTextConstruct() {
  return {
    tokenize: tokenizeMathText,
    resolve: resolveMathText,
    previous,
    name: "mathText",
  };

  function tokenizeMathText(
    this: MicromarkTokenizeContext,
    effects: MicromarkEffects,
    ok: MicromarkState,
    nok: MicromarkState,
  ): MicromarkState {
    let sizeOpen = 0;
    let size = 0;
    let token: MicromarkToken;
    let prevCode: number | null = null;
    let hasData = false;
    return start;

    function start(code: number | null): MicromarkState | undefined {
      effects.enter("mathText");
      effects.enter("mathTextSequence");
      return sequenceOpen(code);
    }

    function sequenceOpen(code: number | null): MicromarkState | undefined {
      if (code === 36) {
        effects.consume(code);
        sizeOpen += 1;
        return sequenceOpen;
      }
      if (
        sizeOpen === 1 &&
        (code === null || code === 32 || code === 9 || isLineEndingCode(code))
      ) {
        return nok(code);
      }
      effects.exit("mathTextSequence");
      return between(code);
    }

    function between(code: number | null): MicromarkState | undefined {
      if (code === null) {
        return nok(code);
      }
      if (sizeOpen === 1 && isLineEndingCode(code)) {
        return nok(code);
      }
      if (code === 36) {
        if (sizeOpen === 1 && (!hasData || prevCode === 32 || prevCode === 9)) {
          return nok(code);
        }
        token = effects.enter("mathTextSequence");
        size = 0;
        return sequenceClose(code);
      }
      if (code === 32) {
        prevCode = 32;
        effects.enter("space");
        effects.consume(code);
        effects.exit("space");
        return between;
      }
      if (isLineEndingCode(code)) {
        prevCode = code;
        effects.enter("lineEnding");
        effects.consume(code);
        effects.exit("lineEnding");
        return between;
      }
      effects.enter("mathTextData");
      return data(code);
    }

    function data(code: number | null): MicromarkState | undefined {
      if (
        code === null ||
        code === 32 ||
        code === 36 ||
        isLineEndingCode(code)
      ) {
        effects.exit("mathTextData");
        return between(code);
      }
      hasData = true;
      prevCode = code;
      if (sizeOpen === 1 && code === 92) {
        effects.consume(code);
        return dataEscaped;
      }
      effects.consume(code);
      return data;
    }

    function dataEscaped(code: number | null): MicromarkState | undefined {
      if (code === null || isLineEndingCode(code)) {
        effects.exit("mathTextData");
        return between(code);
      }
      prevCode = code;
      effects.consume(code);
      return data;
    }

    function sequenceClose(code: number | null): MicromarkState | undefined {
      if (code === 36) {
        effects.consume(code);
        size += 1;
        return sequenceClose;
      }
      if (size === sizeOpen) {
        if (sizeOpen === 1 && code !== null && code >= 48 && code <= 57) {
          return nok(code);
        }
        effects.exit("mathTextSequence");
        effects.exit("mathText");
        return ok(code);
      }
      token.type = "mathTextData";
      hasData = true;
      prevCode = 36;
      return data(code);
    }
  }

  function resolveMathText(events: MicromarkEvent[]): MicromarkEvent[] {
    let tailExitIndex = events.length - 4;
    let headEnterIndex = 3;
    let index: number;
    let enter: number | undefined;

    if (
      (events[headEnterIndex][1].type === "lineEnding" ||
        events[headEnterIndex][1].type === "space") &&
      (events[tailExitIndex][1].type === "lineEnding" ||
        events[tailExitIndex][1].type === "space")
    ) {
      index = headEnterIndex;
      while (++index < tailExitIndex) {
        if (events[index][1].type === "mathTextData") {
          events[tailExitIndex][1].type = "mathTextPadding";
          events[headEnterIndex][1].type = "mathTextPadding";
          headEnterIndex += 2;
          tailExitIndex -= 2;
          break;
        }
      }
    }

    index = headEnterIndex - 1;
    tailExitIndex += 1;
    while (++index <= tailExitIndex) {
      if (enter === undefined) {
        if (index !== tailExitIndex && events[index][1].type !== "lineEnding") {
          enter = index;
        }
      } else if (
        index === tailExitIndex ||
        events[index][1].type === "lineEnding"
      ) {
        events[enter][1].type = "mathTextData";
        if (index !== enter + 2) {
          events[enter][1].end = events[index - 1][1].end;
          events.splice(enter + 2, index - enter - 2);
          tailExitIndex -= index - enter - 2;
          index = enter + 2;
        }
        enter = undefined;
      }
    }
    return events;
  }

  function previous(
    this: MicromarkTokenizeContext,
    code: number | null,
  ): boolean {
    return (
      code !== 36 ||
      this.events[this.events.length - 1][1].type === "characterEscape"
    );
  }
}

export function remarkPandocMath(this: Processor): void {
  (remarkMath as (this: Processor) => void).call(this);
  const data = this.data() as {
    micromarkExtensions?: Array<{ text?: Record<number, unknown> }>;
  };
  const exts = data.micromarkExtensions;
  const lastExt = exts?.[exts.length - 1];
  if (lastExt?.text) {
    lastExt.text[36] = createPandocMathTextConstruct();
  }
}
