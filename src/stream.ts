import * as stream from 'stream';
import { StringDecoder } from 'string_decoder';

import { EDNListParser, ParseOptions } from './parse';

export class ParseEDNListSteam extends stream.Transform {
  parser: EDNListParser;
  private decoder = new StringDecoder('utf8');

  constructor(options?: ParseOptions) {
    super({ readableObjectMode: true });
    this.parser = new EDNListParser(options);
  }

  _transform(chunk: Buffer, encoding, callback): void {
    let values: unknown[];
    try {
      values = this.parser.next(this.decoder.write(chunk));
    } catch (error) {
      callback(error);
      return;
    }
    for (const val of values) {
      this.push(val);
    }
    if (this.parser.isDone()) {
      this.push(null);
    }
    callback();
  }

  _flush(callback): void {
    if (this.parser.started && !this.parser.isDone()) {
      callback(new Error('Unexpected end of EDN input'));
      return;
    }
    callback();
  }
}

export const parseEDNListStream = (
  parseOptions?: ParseOptions,
): ParseEDNListSteam => {
  return new ParseEDNListSteam(parseOptions);
};
