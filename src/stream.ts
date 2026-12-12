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
    const values = this.parser.next(this.decoder.write(chunk));
    for (const val of values) {
      this.push(val);
    }
    if (this.parser.isDone()) {
      this.push(null);
    }
    callback();
  }
}

export const parseEDNListStream = (
  parseOptions?: ParseOptions,
): ParseEDNListSteam => {
  return new ParseEDNListSteam(parseOptions);
};
