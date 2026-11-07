/** 解救团团游戏素材（TOS 对象存储，签名 URL 长期有效） */

type DirKey = 'up' | 'right' | 'down' | 'left'

/** 棋盘小车：5 种颜色 × 4 个朝向的箭头素材 */
export const CAR_IMGS: Record<number, Record<DirKey, string>> = {
  0: {
    up: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-0-up_e16e7780.png?sign=1825576957-34a67d40f0-0-65a0441d9661c806fe572e7b644ebcd564b00cef399cd2746793ee55ac705d54',
    right: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-0-right_d3b4cd64.png?sign=1825576957-4fd8fdd2d9-0-e3420370ee4bce9c705acb76cb85a181aa8c8db00d18ae973936d62019639c0d',
    down: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-0-down_c5c643f2.png?sign=1825576958-de679a6193-0-3dfded696abc3f9b28d7ca98903215f2a9fb6b9db8eac9a3d5f01456f0135f25',
    left: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-0-left_1545c35c.png?sign=1825576958-501f165769-0-a673c906c6db009b2106b758a47e22c76edb555155b54639f324e2df9db73da7',
  },
  1: {
    up: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-1-up_99b8afdf.png?sign=1825576958-97e3571acd-0-2baf47ff7397d5daa5fd4ed67ec696adb79a4cd273a04f50eac100b54ac31b1b',
    right: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-1-right_c3983aeb.png?sign=1825576958-d4ddd3da3e-0-82706cc43d7a5a859cc2055026f5617c63025dfbd96245718d445e2cd066655d',
    down: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-1-down_6cd374bd.png?sign=1825576958-4b5de936cd-0-a7930210839d9a08ca1b23683d44797b4bcf7ae65e39377656714d1776a1b8aa',
    left: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-1-left_11bd68f4.png?sign=1825576958-73aa72f71f-0-3272feea1ba5ecbc178f703e30206fbd230c1e147f759b9ea1936305598e43c5',
  },
  2: {
    up: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-2-up_d23a3f74.png?sign=1825576958-6e23e6fe16-0-09db5cd42e3a0cac946a703c05b2142a6f688aa5805b6078250d725d4487ae7e',
    right: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-2-right_ccf467c8.png?sign=1825576959-dc11c07bb5-0-845414cbd6d65358291d0c554a1c4c9f3bc64617e6eb35dec9cc028c78045c4c',
    down: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-2-down_4fa273f8.png?sign=1825576959-87db45c267-0-a430d488716a72e3ea7e224ff4957c746f8329fe7ccfe6d8db091dac5f290e25',
    left: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-2-left_36d9b183.png?sign=1825576959-1040499ed7-0-9c8e099868e2d0efa93b74431668c40d4bd61d2de7063c6827464ac365b108d1',
  },
  3: {
    up: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-3-up_bf553c45.png?sign=1825576959-44b83abfb6-0-19adbca99789fa8b99aa0d156128440e17e8875dcddd04efe856eff3744a9fa3',
    right: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-3-right_fbf322fc.png?sign=1825576959-737d006ee3-0-20b8bfae6d09911e19180a06e6a8f3d4a039a9de61305f16840de9b616dc4f2b',
    down: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-3-down_e6853bd6.png?sign=1825576959-8b7ee310e9-0-8bbe9fc5ab4e7a0e9e45125685afb8520f97ac7761deee7143d3a56307966147',
    left: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-3-left_5c553fa7.png?sign=1825576959-663d9ef21c-0-29d6afe744206a5c84730723b801dec97a2d23f619d223626a6411123b038ab6',
  },
  4: {
    up: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-4-up_43b889bd.png?sign=1825576960-86eb87e680-0-767e3f0c83fa132d69f14839ca31f0af56195ea35c5197906a64b87a6951667c',
    right: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-4-right_58c6c1e3.png?sign=1825576960-582d426fc6-0-4633f77fe60ebd59ce569d18f68e37b8e8b753169a6293284ca9c707d9a140f7',
    down: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-4-down_abaf137b.png?sign=1825576960-66ceb243ef-0-8ccb87501472e4c28c1add206f1d6f3c47b2cde2a4b352c6ca5defb5cca45a28',
    left: 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/car-4-left_93d8afa9.png?sign=1825576960-c441156cde-0-90bd2072f452db286c4931d9adb9ff3a5c05a5d16a061d4ad7bb079b1f8b7f93',
  },
}

/** 龙头（朝右，朝团团方向爬行） */
export const DRAGON_HEAD = 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/dragon-head-r_97533378.png?sign=1825576960-84a88829fd-0-1c7f36faf686a298a28800bd3fd9d6a7b26e79e0812bb93ccb9d7bd2913aa075'
/** 龙身（彩色分段） */
export const DRAGON_BODY = 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/dragon-body_f80b655f.png?sign=1825576926-a2f063f502-0-cc57197aec66a0de8ca6528ce30221fc73d7cd70e6ec83dd744299ee40701f3d'
/** 炮台 */
export const CANNON = 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/cannon_f51b2378.png?sign=1825576927-6d63213150-0-8360e8b8cb309ccbb3a7aec42fede61852bc41c6abbbf91e53eb69a764e4053f'
/** 炮台（备用形态） */
export const CANNON2 = 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/cannon2_b209d617.png?sign=1825576928-c2f35d02a2-0-e14cd3ba867180acdaa9a4c742abde90ed40c8bab9ac612a0233cf555f54ec56'
/** 公主（团团形象） */
export const PRINCESS = 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/princess_52984f91.png?sign=1825576925-f925320824-0-c13c566e3c6947afb38f99e759f09d9639e0ebb94f7247a15233336342d9bf65'
/** 蜗牛按钮组 */
export const SNAIL_GROUP = 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/rescue-game/cannon-b_3b61dbfe.png?sign=1825576960-1603ae6892-0-d22a91cbb5c2165d2f0e5090ca8287cdccc84b910bd2088df7b1663054fd5e7d'
