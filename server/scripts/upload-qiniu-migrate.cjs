require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') })
const { S3Storage } = require('coze-coding-dev-sdk')
const fs = require('fs')
const path = require('path')

const storage = new S3Storage({
  endpointUrl: process.env.COZE_BUCKET_ENDPOINT_URL,
  accessKey: '',
  secretKey: '',
  bucketName: process.env.COZE_BUCKET_NAME,
  region: 'cn-beijing',
})

async function main() {
  const dir = '/tmp/qiniu2tos/out'
  const out = {}
  for (const f of fs.readdirSync(dir)) {
    const buf = fs.readFileSync(path.join(dir, f))
    const key = await storage.uploadFile({
      fileContent: buf,
      fileName: `assets/app/${f}`,
      contentType: 'image/webp',
    })
    const url = await storage.generatePresignedUrl({ key, expireTime: 315360000 })
    out[f] = url
    console.log(f, '=>', url)
  }
  fs.writeFileSync('/tmp/qiniu2tos/urls.json', JSON.stringify(out, null, 2))
  console.log('done')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
