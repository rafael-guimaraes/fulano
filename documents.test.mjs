import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createDocument, documentReader } from './documents.mjs'

const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'fulano-test-'))
test.after(() => fs.rm(folder, { recursive: true }))

async function roundTrip(name, content) {
  const file = path.join(folder, name)
  await createDocument(file, content)
  return documentReader(file)(file)
}

test('joins unquoted decimal commas', async () => {
  const text = await roundTrip('a.xlsx', 'Despesa,Valor\nAluguel,1200\nMercado,650,50\nInternet,"R$ 1.099,90"\nTotal,=SUM(B2:B4)')
  assert.equal(text, '# Planilha\nDespesa,Valor\nAluguel,1200\nMercado,650.5\nInternet,1099.9\nTotal,(=SUM(B2:B4))')
})

test('rejects rows wider than the header', async () => {
  await assert.rejects(roundTrip('b.xlsx', 'Item,Qtd\nPano, grande,3'), /row 2 has 3 cells/)
})

test('writes readable Word and PowerPoint files', async () => {
  assert.match(await roundTrip('c.docx', '# Título\n\n- **Um**\n\n| A | B |\n|---|---|\n| 1 | 2 |'), /Título[\s\S]*Um[\s\S]*A/)
  assert.match(await roundTrip('d.pptx', '# Capa\n\n## Slide\n\n- Ponto & vírgula'), /Capa[\s\S]*Ponto & vírgula/)
})
