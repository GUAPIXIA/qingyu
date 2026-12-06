/**
 * 构建内置默认模型离线包（语义检索零配置收敛方案 A2）。
 * 按已签名目录下载 bge-small-zh-v1.5 模型文件，逐项校验大小与 SHA-256 后重打包为 .qymodel；
 * manifest.json / signature.json 复用目录既有签名（canonicalJson 签名载荷与键序无关），不引入新私钥。
 * 运行：pnpm exec tsx scripts/build-bundled-model.ts
 * 产物：resources/models/bge-small-zh-v1.5@1.0.0.qymodel（随 electron-builder extraResources 进安装包）。
 */
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'
import { BUILTIN_MODEL_CATALOG, MODEL_CATALOG_PUBLIC_KEY } from '../electron/services/localModels/catalog'
import { verifyManifestSignature } from '../electron/services/localModels/manifest'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = BUILTIN_MODEL_CATALOG.models.find((model) => model.id === 'bge-small-zh-v1.5')
if (!manifest) throw new Error('目录缺少 bge-small-zh-v1.5')
if (!verifyManifestSignature(manifest, MODEL_CATALOG_PUBLIC_KEY)) throw new Error('目录清单签名无效，拒绝打包')

const outDir = join(root, 'resources', 'models')
mkdirSync(outDir, { recursive: true })
const outPath = join(outDir, `${manifest.id}@${manifest.version}.qymodel`)

const zip = new AdmZip()
zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)))
zip.addFile('signature.json', Buffer.from(JSON.stringify({ signature: manifest.catalogSignature }, null, 2)))
for (const file of manifest.files) {
  // 直连 HF 在国内常不可达；镜像内容与上游一致，最终以清单 SHA-256 校验为准。
  const urls = [...file.urls, ...file.urls.map((url) => url.replace('https://huggingface.co/', 'https://hf-mirror.com/'))]
  let data: Buffer | null = null
  for (const url of urls) {
    try {
      const response = await fetch(url)
      if (!response.ok) continue
      data = Buffer.from(await response.arrayBuffer())
      break
    } catch { /* 尝试下一个源 */ }
  }
  if (!data) throw new Error(`下载失败 ${file.path}: 所有源不可达`)
  const hash = createHash('sha256').update(data).digest('hex')
  if (data.length !== file.size || hash !== file.sha256) throw new Error(`模型文件校验失败: ${file.path}`)
  zip.addFile(`files/${file.path}`, data)
  console.log(`verified ${file.path} (${data.length} bytes)`)
}
zip.writeZip(outPath)
console.log(`bundled package written: ${outPath}`)