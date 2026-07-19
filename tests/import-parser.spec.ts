import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parseImportBuffer, parsePasteText } from '../server/utils/import-parser.js';

describe('import parser', () => {
  it('parses pasted Chinese headers', () => {
    const result = parsePasteText('图片名称\t物品描述\t画面要求\t文案\n基础信息\t黑金法袍\t居中展示\t这是一段设定');
    expect(result.errors).toEqual([]);
    expect(result.headers).toEqual({
      image_name: '图片名称',
      item_description: '物品描述',
      visual_requirements: '画面要求',
      copywriting: '文案',
    });
    expect(result.rows).toEqual([
      {
        image_name: '基础信息',
        item_description: '黑金法袍',
        visual_requirements: '居中展示',
        copywriting: '这是一段设定',
      },
    ]);
  });

  it('reports missing required columns', () => {
    const result = parsePasteText('图片名称\t物品描述\n基础信息\t黑金法袍');
    expect(result.errors.join('\n')).toContain('文案');
    expect(result.rows).toHaveLength(0);
  });

  it('parses xlsx buffers and skips duplicate rows', () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['image_name', 'item_description', 'visual_requirements', 'copywriting'],
      ['基础信息', '黑金法袍', '', '这是一段设定'],
      ['基础信息', '黑金法袍', '', '这是一段设定'],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Sheet1');
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const result = parseImportBuffer(buffer, 'sample.xlsx');
    expect(result.headers).toEqual({
      image_name: 'image_name',
      item_description: 'item_description',
      visual_requirements: 'visual_requirements',
      copywriting: 'copywriting',
    });
    expect(result.rows).toHaveLength(1);
    expect(result.warnings.join('\n')).toContain('重复');
  });

  it('parses UTF-8 csv buffers without mojibake', () => {
    const csv = [
      'image_name,item_description,画面要求,copywriting',
      '基础信息,《山水印章》是一组法宝\\n两方印章必须同时出现,表现基础形制,齐静春送给陈平安的四方印章之一',
    ].join('\n');
    const result = parseImportBuffer(Buffer.from(csv, 'utf8'), 'template.csv');
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({
      image_name: '基础信息',
      item_description: '《山水印章》是一组法宝\n两方印章必须同时出现',
      visual_requirements: '表现基础形制',
      copywriting: '齐静春送给陈平安的四方印章之一',
    });
  });

  it('parses quoted multiline csv cells as one row', () => {
    const csv = [
      '图片名称,物品描述,画面要求,文案',
      '基础信息,"第一行描述',
      '第二行描述",表现基础形制,"第一行文案',
      '第二行文案"',
    ].join('\n');
    const result = parseImportBuffer(Buffer.from(csv, 'utf8'), 'multiline.csv');
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      image_name: '基础信息',
      item_description: '第一行描述\n第二行描述',
      visual_requirements: '表现基础形制',
      copywriting: '第一行文案\n第二行文案',
    });
  });
});
