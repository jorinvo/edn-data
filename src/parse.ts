import { EDNChar, EDNKeyword, EDNSymbol, EDNVal } from './types';

interface ParsedEDNArray<O extends ParseOptions> extends Array<ParsedEDN<O>> {}
interface ParsedEDNObject<O extends ParseOptions> {
  [key: string]: ParsedEDN<O>;
}

type MapResult<O extends ParseOptions> = O['mapAs'] extends 'object'
  ? ParsedEDNObject<O>
  : O['mapAs'] extends 'map'
    ? Map<ParsedEDN<O>, ParsedEDN<O>>
    : { map: [ParsedEDN<O>, ParsedEDN<O>][] };

type SetResult<O extends ParseOptions> = O['setAs'] extends 'array'
  ? ParsedEDNArray<O>
  : O['setAs'] extends 'set'
    ? Set<ParsedEDN<O>>
    : { set: ParsedEDNArray<O> };

type ListResult<O extends ParseOptions> = O['listAs'] extends 'array'
  ? ParsedEDNArray<O>
  : { list: ParsedEDNArray<O> };

type KeywordResult<O extends ParseOptions> = O['keywordAs'] extends 'string'
  ? string
  : EDNKeyword;

type SymbolResult<O extends ParseOptions> = O['symbolAs'] extends 'string'
  ? string
  : EDNSymbol;

type CharResult<O extends ParseOptions> = O['charAs'] extends 'string'
  ? string
  : EDNChar;

export type ParsedEDN<O extends ParseOptions = Record<never, never>> =
  | string
  | number
  | boolean
  | null
  | bigint
  | Date
  | ParsedEDNArray<O>
  | MapResult<O>
  | SetResult<O>
  | ListResult<O>
  | KeywordResult<O>
  | SymbolResult<O>
  | CharResult<O>
  | { meta: ParsedEDN<O>; val: ParsedEDN<O> }
  | (undefined extends O['tagHandlers']
      ? { tag: string; val: ParsedEDN<O> }
      : unknown);

export interface ParseOptions {
  mapAs?: 'doubleArray' | 'object' | 'map';
  setAs?: 'object' | 'array' | 'set';
  listAs?: 'object' | 'array';
  keywordAs?: 'object' | 'string';
  symbolAs?: 'object' | 'string';
  charAs?: 'object' | 'string';
  tagHandlers?: { [tag: string]: (val: unknown) => unknown };
  objectKeysAs?: 'object' | 'string';
}

enum ParseMode {
  idle,
  string,
  escape,
  unicode,
  comment,
}
enum StackItem {
  vector,
  list,
  map,
  set,
  tag,
  meta,
}
const stringEscapeMap = {
  t: '\t',
  r: '\r',
  n: '\n',
  b: '\b',
  f: '\f',
  '\\': '\\',
  '"': '"',
};
const spaceChars = [',', ' ', '\t', '\n', '\r'];
const hexRegex = /^[0-9a-fA-F]$/;
const charUnicodeRegex = /^\\u[0-9a-fA-F]{4}$/;
const intRegex = /^[-+]?(0|[1-9][0-9]*)$/;
const bigintRegex = /^[-+]?(0|[1-9][0-9]*)N$/;
const floatRegex = /^[-+]?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?M?$/;

const defaultTagHandlers = {
  inst: (val: EDNVal): Date => {
    if (typeof val !== 'string') {
      throw new Error('#inst value must be a string');
    }
    return new Date(val);
  },
};

// JSON has no BigInt and writes every Set as {}
const objectKeyReplacer = (_key: string, value: unknown): unknown => {
  if (typeof value === 'bigint') {
    return `${value}N`;
  }
  return value instanceof Set ? { set: [...value] } : value;
};

export class EDNListParser {
  stack = [];
  mode = ParseMode.idle;
  state = '';
  result: unknown;
  started = false;
  done = false;
  // Number of discards (#_) that are still waiting for their element to end
  openDiscards = 0;

  mapAs: ParseOptions['mapAs'];
  setAs: ParseOptions['setAs'];
  keywordAs: ParseOptions['keywordAs'];
  symbolAs: ParseOptions['charAs'];
  charAs: ParseOptions['charAs'];
  listAs: ParseOptions['listAs'];
  tagHandlers: ParseOptions['tagHandlers'];
  objectKeysAs: ParseOptions['objectKeysAs'];

  constructor({
    mapAs = 'doubleArray',
    setAs = 'object',
    keywordAs = 'object',
    symbolAs = 'object',
    charAs = 'object',
    listAs = 'object',
    tagHandlers = {},
    objectKeysAs,
  }: ParseOptions = {}) {
    this.mapAs = mapAs;
    this.setAs = setAs;
    this.keywordAs = keywordAs;
    this.symbolAs = symbolAs;
    this.charAs = charAs;
    this.listAs = listAs;
    this.objectKeysAs = objectKeysAs;
    this.tagHandlers = { ...defaultTagHandlers, ...tagHandlers };
  }

  updateStack(): void {
    if (this.stack.length === 0 || this.result === undefined) {
      return;
    }
    const [stackItem, prevState] = this.stack[this.stack.length - 1];
    if (stackItem === StackItem.vector) {
      prevState.push(this.result);
    } else if (stackItem === StackItem.list) {
      prevState.push(this.result);
    } else if (stackItem === StackItem.set) {
      prevState.push(this.result);
    } else if (stackItem === StackItem.map) {
      if (prevState[1].length > 0) {
        prevState[0].push([prevState[1].pop(), this.result]);
      } else {
        prevState[1].push(this.result);
      }
    } else if (stackItem === StackItem.tag) {
      this.stack.pop();
      if (prevState === '_') {
        this.openDiscards--;
        this.result = undefined;
      } else if (this.openDiscards > 0) {
        // Tag handlers must not be called for elements that get discarded.
        this.result = null;
      } else {
        const tagHandler = this.tagHandlers[prevState];
        if (tagHandler) {
          this.result = tagHandler(this.result);
        } else {
          this.result = { tag: prevState, val: this.result };
        }
      }
      this.updateStack();
      return;
    } else if (stackItem === StackItem.meta) {
      if (prevState === null) {
        // The value just parsed is the metadata; store it and wait for the
        // form the metadata is attached to.
        this.stack[this.stack.length - 1][1] = this.result;
        this.result = undefined;
        return;
      }
      // The value just parsed is the target; attach the stored metadata.
      this.stack.pop();
      this.result = { meta: prevState, val: this.result };
      this.updateStack();
      return;
    }
    // TODO: Else error
    this.result = undefined;
  }

  popCollection(char: string, ...expected: StackItem[]) {
    const item = this.stack[this.stack.length - 1];
    if (item === undefined || !expected.includes(item[0])) {
      throw new Error(`Unexpected closing delimiter: ${char}`);
    }
    return this.stack.pop();
  }

  startCollection(item: StackItem, content: unknown[], values: unknown[]) {
    this.match();
    this.updateStack();
    if (this.stack.length === 0 && this.result !== undefined) {
      // A top-level value directly before the collection, as in (1[2])
      values.push(this.result);
      this.result = undefined;
    }
    this.stack.push([item, content]);
  }

  match(): void {
    if (this.state === 'nil') {
      // nil
      this.result = null;
    } else if (this.state === 'true') {
      // Boolean
      this.result = true;
    } else if (this.state === 'false') {
      this.result = false;
    } else if (this.state[0] === ':') {
      // Keyword
      this.result =
        this.keywordAs === 'string'
          ? this.state.substr(1)
          : { key: this.state.substr(1) };
    } else if (this.state[0] === '#') {
      // Tag
      this.stack.push([StackItem.tag, this.state.substr(1)]);
      this.result = undefined;
    } else if (intRegex.test(this.state)) {
      // Int
      this.result = parseInt(this.state, 10);
    } else if (floatRegex.test(this.state)) {
      // Float
      this.result = parseFloat(this.state);
    } else if (bigintRegex.test(this.state)) {
      this.result = BigInt(this.state.substr(0, this.state.length - 1));
    } else if (this.state[0] === '\\') {
      // Char
      // TODO: invalid if nothing follows the \
      let c: string;
      if (this.state === '\\space') {
        c = ' ';
      } else if (this.state === '\\newline') {
        c = '\n';
      } else if (this.state === '\\return') {
        c = '\r';
      } else if (this.state === '\\tab') {
        c = '	';
      } else if (this.state === '\\\\') {
        c = '\\';
      } else if (charUnicodeRegex.test(this.state)) {
        // \uNNNN character literal (#3)
        c = String.fromCharCode(parseInt(this.state.slice(2), 16));
      } else {
        c = this.state.substr(1);
      }
      if (this.charAs === 'string') {
        this.result = c;
      } else {
        this.result = { char: c };
      }
    } else if (this.state !== '') {
      // Symbol
      if (this.symbolAs === 'string') {
        this.result = this.state;
      } else {
        this.result = { sym: this.state };
      }
    }
    this.state = '';
  }

  next(str: string): (EDNVal | undefined)[] {
    const values = [];
    for (let i = 0; i < str.length; i++) {
      if (this.stack.length === 0 && this.result !== undefined) {
        values.push(this.result);
        this.result = undefined;
      }

      const char = str[i];

      if (this.mode === ParseMode.idle) {
        if (this.state === '\\' && ',;"()[]{}'.includes(char)) {
          // A delimiter right after a backslash is the character literal
          // itself (\" \( \) \[ \] \{ \} \; \,), not a delimiter.
          this.state += char;
          continue;
        }
        if (char === '"') {
          this.match();
          this.updateStack();
          this.mode = ParseMode.string;
          this.state = '';
          continue;
        }
        if (char === ';') {
          this.match();
          this.updateStack();
          this.mode = ParseMode.comment;
          continue;
        }
        if (spaceChars.includes(char)) {
          this.match();
          this.updateStack();
          continue;
        }
        if (char === '}') {
          this.match();
          this.updateStack();
          const [stackItem, prevState] = this.popCollection(
            char,
            StackItem.map,
            StackItem.set,
          );
          if (stackItem === StackItem.map) {
            // TODO: What if map is closed too early?
            if (prevState[1].length > 0) {
              throw new Error(
                'Map literal must contain an even number of forms',
              );
            }
            if (this.mapAs === 'object') {
              this.result = prevState[0].reduce((memo, [k, v]) => {
                let key = k;
                let value = v;
                /**
                 * This setting ensures the back-compatibility
                 *
                 * The problem: Our EDN source will provide me the following
                 * [407 {:someKey "lovely-value"}] #{123}
                 *
                 * The existing behavior will serialize that to:
                 * [407,[object Object]]: [123]
                 * which is both invalid and prone to key clashes
                 *
                 * In presence of the new option the whole key will be stringified as JSON to resolve both problems.
                 * '[407,{"someKey":"lovely-value"}]': [123]
                 *
                 * That will make the key unique and readable and won't change the value format
                 *
                 * For option value 'object' we will go one step further to wrap the pair in easy to access object
                 *
                 * '[407,{"someKey":"lovely-value"}]': {
                 *    key: [407, {someKey: "lovey-value"}],
                 *    value: [123]
                 * }
                 */
                if (typeof k === 'object' && this.objectKeysAs) {
                  key = JSON.stringify(k, objectKeyReplacer);
                  if (this.objectKeysAs === 'object') {
                    value = {
                      key: k,
                      value,
                    };
                  }
                }
                return Object.defineProperty(memo, key, {
                  configurable: true,
                  enumerable: true,
                  value,
                  writable: true,
                });
              }, {});
            } else if (this.mapAs === 'map') {
              this.result = new Map(prevState[0]);
            } else {
              this.result = { map: prevState[0] };
            }
          } else {
            if (this.setAs === 'array') {
              this.result = prevState;
            } else if (this.setAs === 'set') {
              this.result = new Set(prevState);
            } else {
              this.result = { set: prevState };
            }
          }
          this.updateStack();
          continue;
        }
        if (char === ']') {
          this.match();
          this.updateStack();
          const [, prevState] = this.popCollection(char, StackItem.vector);
          this.result = prevState;
          this.updateStack();
          continue;
        }
        if (char === ')') {
          this.match();
          this.updateStack();
          if (this.stack.length === 0) {
            if (this.result !== undefined) {
              values.push(this.result);
            }
            this.done = true;
            return values;
          }
          const [, prevState] = this.popCollection(char, StackItem.list);
          if (this.listAs === 'array') {
            this.result = prevState;
          } else {
            this.result = { list: prevState };
          }
          this.updateStack();
          continue;
        }
        if (char === '[') {
          this.startCollection(StackItem.vector, [], values);
          continue;
        } else if (char === '(') {
          if (!this.started) {
            this.started = true;
            continue;
          }
          this.startCollection(StackItem.list, [], values);
          continue;
        }
        const statePlusChar = this.state + char;
        if (statePlusChar === '#_') {
          this.stack.push([StackItem.tag, char]);
          this.openDiscards++;
          this.result = undefined;
          this.state = '';
          continue;
        }
        if (statePlusChar.endsWith('#{')) {
          this.state = this.state.slice(0, -1);
          this.startCollection(StackItem.set, [], values);
          this.state = '';
          continue;
        }
        if (char === '^' && this.state === '') {
          // Metadata: read the metadata form, then attach it to the next form.
          this.match();
          this.updateStack();
          this.stack.push([StackItem.meta, null]);
          this.result = undefined;
          continue;
        }
        if (char === '{') {
          this.startCollection(StackItem.map, [[], []], values);
          this.state = '';
          continue;
        }
        this.state += char;
        continue;
      } else if (this.mode === ParseMode.string) {
        if (char === '\\') {
          this.stack.push([this.mode, this.state]);
          this.mode = ParseMode.escape;
          this.state = '';
          continue;
        }
        if (char === '"') {
          this.mode = ParseMode.idle;
          this.result = this.state;
          this.updateStack();
          this.state = '';
          continue;
        }
        this.state += char;
      } else if (this.mode === ParseMode.escape) {
        if (char === 'u') {
          // \uNNNN: collect the 4 hex digits, which may span stream chunks
          this.mode = ParseMode.unicode;
          this.state = '';
          continue;
        }
        const escapedChar = stringEscapeMap[char];
        if (escapedChar === undefined) {
          throw new Error(`Unexpected escape character: \\${char}`);
        }
        const [stackItem, prevState] = this.stack.pop();
        this.mode = stackItem;
        this.state = prevState + escapedChar;
      } else if (this.mode === ParseMode.unicode) {
        if (!hexRegex.test(char)) {
          throw new Error(`Invalid unicode escape: \\u${this.state}${char}`);
        }
        this.state += char;
        if (this.state.length === 4) {
          const codePoint = parseInt(this.state, 16);
          const [stackItem, prevState] = this.stack.pop();
          this.mode = stackItem;
          this.state = prevState + String.fromCharCode(codePoint);
        }
      } else if (this.mode === ParseMode.comment) {
        if (char === '\n') {
          this.mode = ParseMode.idle;
        }
      }
    }
    return values;
  }

  isDone(): boolean {
    return this.done;
  }
}

export function parseEDNString<
  O extends ParseOptions = Record<never, never>,
>(edn: string, parseOptions?: O): ParsedEDN<O> {
  // TODO: Best to refactor to have a core parser wrapping in a list
  const parser = new EDNListParser(parseOptions);
  const values = parser.next('(' + edn + '\n');
  if (parser.isDone()) {
    // The input itself closed the wrapping list
    throw new Error('Unexpected closing delimiter: )');
  }
  if (parser.stack.length > 0) {
    throw new Error('Unexpected end of EDN input');
  }
  values.push(...parser.next(')'));
  if (!parser.isDone()) {
    throw new Error('Unexpected end of EDN input');
  }
  const [result] = values;
  if (result === undefined) {
    return null;
  }
  return result as ParsedEDN<O>;
}
