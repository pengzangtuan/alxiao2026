const { FetchClient, Config } = require('coze-coding-dev-sdk');
const fs = require('fs');

const URL =
  'https://code.coze.cn/api/sandbox/coze_coding/file/proxy?expire_time=-1&file_path=assets%2F%E8%86%A8%E8%83%80%E5%9B%A2%E6%B6%88%E6%B6%88%E4%B9%90%E8%90%A5%E9%94%80%E6%B8%B8%E6%88%8F-K3%E7%BC%96%E7%A8%8B%E6%8A%95%E5%96%82%E5%BC%80%E5%8F%91%E8%A7%84%E6%A0%BC%E4%B9%A6-v2.md.docx&nonce=0db8717e-ce2c-4a9a-bada-a543e4250f25&project_id=7666392936468480040&sign=37e7ff96845a7f46d67117ba0080de8ec696faaeb115359c7658435eec2d8814';

(async () => {
  const client = new FetchClient(new Config());
  const res = await client.fetch(URL);
  console.log('status', res.status_code, res.status_message, 'title', res.title, 'type', res.filetype);
  const text = res.content
    .filter((i) => i.type === 'text')
    .map((i) => i.text)
    .join('\n');
  fs.writeFileSync('/tmp/game-spec.md', text || '');
  console.log('chars', (text || '').length);
})().catch((e) => {
  console.error('ERR', e && e.message);
  process.exit(1);
});
