import { DictationWord } from '../types';

export const formatWords = (words: DictationWord[]) =>
  words.reduce(
    (text, word) =>
      !text || word.join ? text + word.text : `${text} ${word.text}`,
    '',
  );
