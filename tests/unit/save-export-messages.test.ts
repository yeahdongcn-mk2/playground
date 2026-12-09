import { describe, expect, it } from 'vitest';
import { saveExportFailureMessage } from '../../src/app/save-export-messages';
import type { SaveExportErrorCode } from '../../src/app/save-export';
import {
  SAVE_FILE_MAX_BYTES,
  SAVE_FILE_MAX_KEYS,
} from '../../src/share/save-file';

/**
 * Every code in the export failure union, listed independently of the module
 * under test so a code silently dropped from the table is still exercised here.
 */
const ALL_CODES: readonly SaveExportErrorCode[] = [
  'storage-unavailable',
  'invalid-input',
  'invalid-json',
  'invalid-format',
  'unsupported-version',
  'invalid-app',
  'invalid-exported-at',
  'invalid-keys',
  'invalid-key',
  'prototype-key',
  'invalid-value',
  'too-many-keys',
  'too-large',
  'unsupported-mode',
  'download-unavailable',
];

/** At least one CJK ideograph: the copy must be Chinese, not English. */
const CHINESE = /[\u4e00-\u9fff]/;

/** No Latin letters at all: the records page is a Chinese UI. */
const ASCII_LETTER = /[A-Za-z]/;

describe('saveExportFailureMessage', () => {
  it('covers all 15 export failure codes exactly once', () => {
    expect(ALL_CODES).toHaveLength(15);
    expect(new Set(ALL_CODES).size).toBe(15);
  });

  it.each(ALL_CODES)('%s 的文案非空且为中文', (code) => {
    const message = saveExportFailureMessage(code);
    expect(message.trim()).not.toBe('');
    expect(message).toMatch(CHINESE);
    expect(message).not.toMatch(ASCII_LETTER);
  });

  it('钉住关键 code 的具体中文文案', () => {
    expect(saveExportFailureMessage('storage-unavailable')).toBe(
      '浏览器本地存储不可用，无法导出存档。',
    );
    expect(saveExportFailureMessage('too-many-keys')).toBe(
      `保存的键超过 ${SAVE_FILE_MAX_KEYS} 个，无法导出存档。`,
    );
    expect(saveExportFailureMessage('too-large')).toBe(
      `存档文件超过 ${SAVE_FILE_MAX_BYTES} 字节，无法导出。`,
    );
    expect(saveExportFailureMessage('download-unavailable')).toBe(
      '当前浏览器无法下载文件，导出失败。',
    );
  });

  it('用 save-file 实际上限生成文案中的数字', () => {
    expect(SAVE_FILE_MAX_KEYS).toBe(200);
    expect(SAVE_FILE_MAX_BYTES).toBe(524288);
    expect(saveExportFailureMessage('too-many-keys')).toContain('200');
    expect(saveExportFailureMessage('too-large')).toContain('524288');
  });

  it('未知 code 返回通用中文兜底', () => {
    const message = saveExportFailureMessage(
      'not-a-real-code' as SaveExportErrorCode,
    );
    expect(message).toBe('导出存档失败，请重试。');
    expect(message).toMatch(CHINESE);
    expect(message).not.toMatch(ASCII_LETTER);
  });

  it('对象原型键不会被当成文案', () => {
    for (const inherited of ['constructor', '__proto__', 'toString']) {
      expect(
        saveExportFailureMessage(inherited as SaveExportErrorCode),
      ).toBe('导出存档失败，请重试。');
    }
  });
});
