import { promises as fs } from 'node:fs'
import path from 'node:path'

const BUILT_IN = path.join(import.meta.dirname, 'skills')

function parse(id, source) {
  const match = source.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!match) return null
  const fields = Object.fromEntries(match[1].split('\n').map(line => {
    const split = line.indexOf(':')
    return [line.slice(0, split).trim(), line.slice(split + 1).trim()]
  }))
  return { id, name: fields.name || id, description: fields.description || '', tools: fields.tools === 'true', instructions: match[2].trim() }
}

async function readFolder(folder) {
  const files = (await fs.readdir(folder).catch(() => [])).filter(file => /^[a-z0-9-]+\.md$/.test(file))
  const skills = await Promise.all(files.map(async file => parse(file.slice(0, -3), await fs.readFile(path.join(folder, file), 'utf8'))))
  return skills.filter(Boolean)
}

export async function listSkills(folder) {
  const builtIn = await readFolder(BUILT_IN)
  const custom = await readFolder(folder)
  const skills = new Map(builtIn.map(skill => [skill.id, { ...skill, builtIn: true, edited: false }]))
  for (const skill of custom) skills.set(skill.id, { ...skill, builtIn: skills.has(skill.id), edited: true })
  return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

const line = (value, limit) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit)

export async function saveSkill(folder, id, { name, description, tools, instructions }) {
  if (!line(name, 60) || !line(description, 200) || !String(instructions || '').trim()) throw new Error('name, description and instructions are required')
  await fs.mkdir(folder, { recursive: true })
  await fs.writeFile(path.join(folder, `${id}.md`), `---\nname: ${line(name, 60)}\ndescription: ${line(description, 200)}\ntools: ${Boolean(tools)}\n---\n${String(instructions).trim().slice(0, 8000)}\n`)
}

export const deleteSkill = (folder, id) => fs.rm(path.join(folder, `${id}.md`), { force: true })
