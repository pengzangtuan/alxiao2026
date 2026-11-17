import { Injectable } from '@nestjs/common';

/**
 * 营销图片素材统一出口。
 *
 * 背景：小程序主包体积受限，营销图片的 TOS 签名 URL 较长（每张约 200 字符），
 * 若硬编码在前端页面中会占用主包体积。这里统一收敛到后端，前端运行时拉取，
 * 既规避包体积占用，也便于后续迁移为数据库可运营配置。
 */
@Injectable()
export class MarketingAssetsService {
  private readonly assets = {
    lottery: {
      logo: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/popup_mascot_box_v3_7348436c_cd186a3a.png?sign=2102468949-167c99c778-0-ee299d9fb5b1b984bc8995b3ca408bb0555e8af4bc2e341103b3fcf05a721952',
      title_card:
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/box/banner_64f749a5.webp?sign=2110284805-b634da936f-0-8753aa9c2786879c9cdfa31fc6042952f6e4f6a1a4ef443ff500abbd843457ad',
      mascot_popup:
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/popup_mascot_box_v3_7348436c_cd186a3a.png?sign=2102468949-167c99c778-0-ee299d9fb5b1b984bc8995b3ca408bb0555e8af4bc2e341103b3fcf05a721952',
      boxes: [
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/box/box01_3af8c5c1.webp?sign=2110284806-e01763cf2e-0-218a8a92f0c43ecf9a7ddedc128fce66efa00e3beef36e107c9496c86e4be726',
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/box/box02_407279fc.webp?sign=2110284806-19a02eca6d-0-08667d5d4198343e93e833b49cfed0fea4632bd0cda94aed2455a02882d9f832',
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/box/box03_cb9ed4d7.webp?sign=2110284806-e7022bd7f0-0-6de5f2b50b4a1a873151236801613d110bbd5a0e8ec6ffe993c6da6d7d2ed1a3',
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/box/box04_19dd627b.webp?sign=2110284806-06f8fe889d-0-1c12fe6e250d28ac3fc320628ce037a0012535caa0df57fa934e0d7f24307b63',
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/box/box09_fd98618a.webp?sign=2110284807-afc3812fdb-0-61815897f84317472eac3905c624e8733ce3ec8de5117d31875f3bc3899f81d9',
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/box/box06_9429739a.webp?sign=2110284806-85c5e0a99c-0-ed3b62b94bad4c0e4c7b811d722fd22e0a0bda13cef85f0e8c0cae8f8b32f153',
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/box/box07_592feb3e.webp?sign=2110284807-113e3c588c-0-dc7569ef3ff4b43e0dd17e0b04fb1ced67db21f78a2b3d206e2379606e864789',
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/box/box08_a46fc54b.webp?sign=2110284807-7566bc32ae-0-6ae187f26b80f692dc4016176b9d07aeb6547dcf458ea04474c2d1233523a7e7',
        'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/box/box09_fd98618a.webp?sign=2110284807-afc3812fdb-0-61815897f84317472eac3905c624e8733ce3ec8de5117d31875f3bc3899f81d9',
      ],
    },
    merchant_prize_title:
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/merchant_prize_15989176.webp?sign=2110284972-d27d3b8122-0-f32e9ff14d4e9c6e84a791301f74d589d6b70ce2d2edcc0ae423047a3b07c853',
    match_game_tiles: [
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/tile1_e054cccd.webp?sign=2110285409-6438407697-0-64fd2c9b033d8c385b23bcc5bd2e2d7d1354e5e8037c350466a4c461ac8a3621',
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/tile2_0c1aecd7.webp?sign=2110285409-41e20fe74d-0-4c904d57bab8d3e88c02e788377f7c94557ccc34b3b94610c0e509ce9fd521d6',
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/tile3_5ffa62cf.webp?sign=2110285409-3eb01b752f-0-ade476166429696d69a684adc64df6dd0a19674b2fd36502700ba136fc170b23',
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/tile4_9963a04b.webp?sign=2110285410-3740f672a6-0-020b6dd863cdf8986618d8c937086f138a8341971ed3277ac8b0b1a68c285a86',
      'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/assets/app/tile5_4c1a94a6.webp?sign=2110285410-b3cc8e477c-0-d0310225f273b5bd888a9e976efb7601e9d31ff7a88ab2e81fbd6d87e1c8ca22',
    ],
  };

  getAssets() {
    return this.assets;
  }
}
