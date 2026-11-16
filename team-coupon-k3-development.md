# 膨胀团 · 门店组队摇券开发任务书（投喂 K3）

> 交付阶段：需求与 UI 设计，尚未实现。本文中的新表、路由、字段均为建议设计，不代表现有能力。请先读仓库再执行。三套原型仅选一套实现。禁止替换现有组队抽盲盒模块。

## 1. 可直接复制给 K3 的任务

你是本仓库的全栈开发工程师。请开发独立门店营销模块「组队抢优惠券」，技术栈沿用 Taro 4 / React 18 / NestJS / 项目现有 Supabase 能力。先读取 AGENTS.md、现有营销管理、优惠券、订单、核销和订阅消息代码，遵循项目规范。使用 pnpm、现有 UI 组件和 Network 请求封装；数据库按项目集成规范执行迁移。不要改造原有组队抽奖、果园、游戏和分销规则。按本文业务约束及用户最终选择的 HTML 原型实施。开发计划必须先前端，再后端；每项后端任务内部完成接口实现、curl 测试、前后端匹配验证，之后 pnpm validate 和构建。不要把静态演示当成真实业务交付。

## 2. 产品范围与默认规则

门店营销管理新增「组队摇券」卡片及独立开关。C 端从门店活动入口进入：团长选择人数档位 → 创建队伍 → 微信分享队伍 → 好友登录参团 → 满员 → 尝试发送微信订阅提醒 → 每位成员分别点击开始，获得独立连续 30 秒摇券时段 → 每次有效摇动请求服务器抽券 → 已获得券即时进入个人中心「我的优惠券」 → 门店套餐抵扣或到店核销。

| 项目 | 规则 |
| --- | --- |
| 人数 | 包含团长；示例 2/3/5 人，各自绑定独立奖池，不是同一池只改文案 |
| 参与资格 | 默认免费、不要求下单；同一用户同一活动仅一次，后续运营可配置每日一次（明确自然日时区 Asia/Shanghai） |
| 组队有效期 | 默认创建后 24 小时；超过活动结束时间则取较早值 |
| 满员后开抢期限 | 默认满员后 24 小时，且不晚于活动结束时间；未开始成员届时失去本次机会 |
| 每人时间 | 首次成功调用 start 后连续 30 秒；不会因切后台、断线、刷新、重复进入而重置或暂停 |
| 有效摇动 | 默认最短间隔 800ms，最多 30 次有效抽取、最多得券 10 张；均可在活动发布前配置并公示 |
| 奖励 | 可能未中；不承诺必中。每次随机独立、实际概率受库存影响，规则页说明 |
| 关停 | 普通关闭阻止新建/新加入，保留已满员队伍至领取期限；另设确认后的紧急终止，停止新抽取但已入账券仍有效 |
| 配置版本 | 发布形成不可变版本；新队用新版本，老队保持人数、奖池及概率规则快照。库存在同一版本同一人数档位共享 |

上述时间与次数是建议默认值，不是用户额外指定的硬性要求；管理端需清楚展示。正式发布前由运营确定活动文案、概率说明和奖券有效期。

## 3. 页面与交互规格

1. 活动首页：门店、活动结束时间、人数档位、各档奖池预览、三步说明、参与限制、主按钮「选好人数，发起组队」。示例奖品为满 59 减 10、招牌奶茶商品券、指定烤鱼 8 折券。
2. 队伍页：已加入人数/目标人数、头像与团长标识、招募倒计时、邀请按钮、参团按钮、订阅提醒按钮、奖池与规则入口。好友不能只看链接就被自动加入，须主动确认。满员时转为「组队成功，开始我的 30 秒」，显示自己的未开始/进行中/已结束状态。
3. 摇券页：大号服务端校时倒计时、摇动主视觉、实时已得券数量、最新所得券浮层、网络状态、可关闭音效/震动开关。未点开始前不得启动计时。手机动作触发包裹抖动→能量环→券飞入券袋，反馈不能阻断下一次抽取。每次结果必须来自服务器，动画不能自行发奖。
4. 结果页：获得券列表、券种/金额/门槛/门店/有效期/指定商品范围、「去使用」「查看商品券」。无所得时显示真实结果，不生成假券。
5. 我的优惠券：可用/使用中/已使用/已过期；金额券和折扣券跳可用套餐列表，商品券打开核销码详情。禁止在分享页展示个人券码。
6. 门店配置：模块开关、活动起止、人数档、每档奖池、奖品分类/库存/权重/有效期/限领、使用门槛及适用商品、发布预览、紧急停止、运营数据。人数至少 2，人数不得重复，权重非负且总和有效；无有效库存不能发布。

三套 HTML 各自包含以上关键流程的状态切换（发起、队伍、摇券、券包、配置），属于演示，不接真实微信授权、分享、发券和核销。

## 4. 三类奖券的精确语义

| 类型 | 必填配置 | 使用方式 |
| --- | --- | --- |
| 满减优惠券 cash | 减免额、最低消费、适用门店/套餐、有效期 | 门店套餐结算抵扣；不兑现、不跨店 |
| 商品券 goods | 商品 ID、商品名快照、兑换数量、核销门店、有效期 | 到店出示独立核销二维码；不直接当金额抵扣，不要求再次下单 |
| 指定商品折扣券 item_discount | 商品 ID 集合、折扣率、最高减免、最低消费、有效期 | 仅对订单中匹配商品的可计价金额打折，不对整个套餐随意打折 |

金额以分存储、整数计算；折扣存整数基点或明确约定 8000=八折，禁止浮点累计。券面展示「8 折」而非「减免 80%」。默认一单一券、不与其他活动券叠加、不得抵运费/附加费，实际支付不低于 1 分，退款不补回已过期券。套餐组合若无法可靠拆出指定商品的成交分摊金额，则该套餐不能使用指定商品券；管理端必须提示，禁止把组合标价冒充成交价。商品券默认整张一次核销，非部分核销。

## 5. 与现有项目对接边界（已核对）

- 现有 `server/src/modules/merchant-marketing/merchant-marketing.controller.ts` 提供门店活动管理；新增独立活动类型及入口，不覆盖原营销活动数据。
- 现有 `server/src/modules/coupons/coupons.service.ts` 从 `discount_coupons` 读取折扣券，含 unused/locked、门店、套餐、订单锁定及孤儿锁回收。它不等于完整支持三类新券；建议新券独立台账，用适配器汇入「我的优惠券」。任何对旧查询增加来源都要保证旧字段兼容。
- 现有 `team-lottery` 是组队抽盲盒；新模块建议 `team-coupon`，不能直接复用其付款、退款、奖池及成团逻辑。
- 现有 `notification`、微信订阅发送与模板配置可复用基础发送通道，新增事件与配置键，不覆盖旧模板。
- 下单接入统一优惠券适配层：quote → lock → consume/release；仅选择新来源券时使用新规则。旧订单、旧券、旧核销继续走原路径。
- 新模块奖池独立，不扣减旧 `prizes.stock`，不改变首页原奖池进度算法。
- 本文不假定现有登录鉴权已覆盖所有路由。新接口必须从登录态取得用户 ID，不信任 body.user_id；商家操作校验服务端门店权限。

## 6. 建议新增数据模型

所有表使用独立前缀 `team_coupon_`，created_at/updated_at 均为 timestamptz；外键类型沿用真实仓库，门店 ID 不凭空改成 UUID。

| 表 | 关键字段与约束 |
| --- | --- |
| activities | id、merchant_id、enabled、status(draft/published/paused/terminated)、start_at/end_at、current_version_id；门店独立 |
| versions | activity_id、version_no、rules_json、published_at；发布后只读 |
| tiers | version_id、member_count、pool_id；unique(version_id,member_count) |
| rewards | pool_id、kind、title、amount_cent、min_spend_cent、discount_bps、discount_cap_cent、product_ids、package_ids、validity、initial_stock、remaining_stock、weight、user_limit；库存≥0 |
| teams | activity/version/tier/merchant、leader_id、target_size、member_count、status(recruiting/ready/expired/terminated)、expires_at、ready_at、claim_deadline；公开分享 ID 使用不可枚举随机值 |
| memberships | team_id、user_id、role、joined_at；unique(team_id,user_id)，同活动参与限制另设唯一 participation_key |
| sessions | membership_id unique、status、started_at、ends_at、attempt_count、won_count；只可第一次创建，30 秒不能重置 |
| draws | session_id、request_id、seq、reward_id nullable、result、created_at；unique(session_id,request_id)，相同请求返回原结果 |
| vouchers | id、owner_id、merchant_id、reward/draw/source、kind、规则快照、status(unused/locked/used/expired)、expires_at、locked_order_id、locked_at、used_at；unique(draw_id) |
| redemptions | voucher_id unique、merchant_id、operator_id、redeemed_at、request_id；审计到人 |
| outbox | event_key unique、event_type、payload、status、attempts、next_retry_at；事务提交后发送订阅消息 |

另需 order 优惠引用适配：coupon_source + coupon_id + 优惠金额及规则快照，不重用可能与旧券冲突的 ID 空间。统计按 merchant/activity/version/tier 聚合，不能用全站中奖记录模拟本活动发放量。

## 7. 状态机与并发事务（必须真实落地）

- 创建队伍：校验活动版本、时间、参与资格；一次事务写队伍及团长成员，团长计入人数。
- 加入队伍：锁定队伍行，验证 recruiting 和未超时、去重成员、检查剩余席位；最后一人加入只触发一次 ready、计算 claim_deadline，写入每位成员唯一 outbox 事件。满员后禁止退出、替补及改档，避免权益重复。
- 开始时段：锁 membership/session；检查本人是 ready 队伍成员且未过截止；一次写 started_at/ends_at=server_now+30秒。重试返回同一 session 和原 ends_at。
- 摇券事务：先检查幂等结果，再锁 session（同人串行），用数据库时钟验证 now < ends_at，校验频率、次数及限领；服务端安全随机按有效奖品权重抽取，库存扣减必须条件 remaining_stock>0。抽取、库存扣减、draw 记录、voucher 入账在同一事务，任一失败回滚。库存竞争失败可有限重抽，不能负库存或发无库存券。
- 不信任动作次数/前端时间，不按手机高频传感器事件逐条发请求。抽取服务器以事务内校验时间为准；到期才送达的不补发，已完成事务但响应丢失的可用相同 request_id 取回原结果。
- 每人领券上限不代表概率保证。全部奖品耗尽时返回明确 POOL_EMPTY；未中奖也保存 draw，计入次数。
- 个人倒计时用 ends_at-server_time 校时，展示为 max(0,ceil(剩余毫秒/1000))；回前台重查，禁止 setInterval 累减作为准入依据。
- 事务可用项目 Supabase PostgreSQL RPC 实现，服务端私有调用；不要把多次 REST 更新当原子事务。数据库函数要明确权限、固定 search_path、禁止匿名直接发券。

## 8. API 契约（新接口设计）

统一 `/api/team-coupon`；NestJS Controller 不重复写 api。成功 GET/POST/PUT 均 HTTP 200；响应 `{code:200,msg:'success',data:{...}}`。错误使用恰当 400/401/403/404/409/410/429/503；不能把异常伪装成功。客户端 Network 输出脱敏请求/响应，不记录登录凭据、二维码令牌。

| 方法/路径 | 输入 | 返回关键字段 |
| --- | --- | --- |
| GET /activities/:id | 登录态可选 | merchant、活动、tiers、公开奖品、rules、server_time |
| POST /teams | activity_id、tier_id、request_id | team、share_path |
| GET /teams/:id | 登录态 | 队伍公开成员、my_status、expires_at、claim_deadline、server_time；非本人不返回 session/券 |
| POST /teams/:id/join | request_id | team、my_membership、ready |
| POST /teams/:id/start | request_id | session_id、started_at、ends_at、server_time、attempt/win_limits |
| POST /sessions/:id/draw | request_id、seq | result(won/miss)、voucher nullable、attempt_count、won_count、ends_at、server_time |
| GET /sessions/:id | 登录态 | 本人会话、获券、服务端时间（断线恢复） |
| GET /vouchers | status、cursor | 本人券列表，不能传任意 user_id 查询 |
| POST /vouchers/quote | package_id、quantity、voucher_id | eligible、reason、discount_cent、payable_cent，由服务端取价 |
| POST /vouchers/:id/redemption-token | 登录态 | 短时有效单用途令牌及 expires_at，供商品券二维码展示 |
| POST /redemptions/verify | token、request_id | 核销结果；仅授权门店核销员 |
| GET/PUT /admin/activities/:id | 服务端门店身份、配置 DTO | 草稿/保存版本及校验错误 |
| POST /admin/activities/:id/publish | request_id | 新版本、发布结果 |
| POST /admin/activities/:id/toggle | enabled | 当前开关，普通关闭遵循保留 ready 规则 |
| POST /admin/activities/:id/terminate | reason、request_id | 紧急终止结果与审计信息 |

分享 path 为已注册小程序页面相对路径并带 teamId，不放个人令牌。不要构造虚假公网地址。订单锁券/确认/释放是订单服务内部受控操作，不提供匿名可任意调用的消费接口。

## 9. 微信分享、订阅消息与摇一摇

- 微信页面实现 onShareAppMessage；只能由用户主动分享，不自动读取群成员、不声称能验证分享成功。分享入口不作为参团证明，实际 join 事务为准。
- 在加入队伍或「成团提醒」按钮交互内申请一次性订阅；模板 ID 从配置取，须开放平台选用可用的组队成功类模板并映射真实字段。用户拒绝、模板未配置、额度耗尽、微信发送失败，都不影响成团和开抢。页面展示「可回队伍页查看」，不能写必达。
- outbox 工作者提交后发消息、退避重试、事件唯一去重；已结束队伍不继续发过期提醒。不承诺外部渠道严格 exactly-once。
- Taro.getEnv 同时识别 WEAPP/TT；微信加速度计在页面挂载/开抢后注册、离开移除，权限失败给明确提示。抖音能力先核实；不支持时采用替代交互。
- 摇动以加速度变化、阈值和冷却时间识别一次事件，不是用绝对加速度超过重力就算摇动。只在会话进行中触发；无权限/行动不便/H5 提供等价「点按摇券」，走相同后端限流和奖池，不降低概率。
- 过场：120–180ms 压缩 → 240ms 摇摆 → 400ms 券飞入袋；粒子数量约 12–20，不每帧 setState；优先 transform/opacity，提供减少动效模式；音效用户点击后开启，尊重静音和关闭设置。
- 原型点击「模拟满员/点按摇券」是演示功能，严禁出现在正式后台或允许客户端自行成团。

## 10. 订单抵扣、退款与核销

结算先 quote，创建待支付订单时事务锁券并保存服务端优惠快照；锁券必须唯一，重复下单不能同时占用。支付回调幂等置 used，取消/超时释放为 unused（如已过期则 expired）。quote 与真正 lock 均校验门店、归属、商品范围、门槛、时间和当前状态，前端传金额无效。

退款按实际支付金额分摊，不退未支付的券面额。默认全额退款且未核销时退还仍有效优惠券；部分退款不退整券，需按优惠后分摊执行，禁止通过拆单退款套取现金。商品券核销一次且不可重复用；二维码是短时服务端令牌，不含手机号、静态券 ID 可核销信息。扫码后服务端验证券归属门店、操作员权限、有效期、未使用，并原子核销；重复请求返回已核销事实，不能重复扣库存。

## 11. 三套 UI 方案

A「果冻红包派对」：品牌红 + 奶油中性底 + 草莓粉点缀。软弹红包角色、大圆角、蓬松能量环、券卡飞入袋；最接近当前 E3 首页。强推荐优先落地。

B「潮玩能量站」：品牌红 + 冷灰中性底 + 薄荷/柠檬点缀。收藏卡标签、队员能量格、机械摇摆红包核心；年轻有冲击但正文保持清晰，避免大面积刺眼闪烁。

C「奶油券券机」：品牌红 + 暖灰中性底 + 杏黄/雾蓝点缀。圆润抽奖机、票据锯齿、摇动出券轨道、收集册；更强调实体券与到店消费。

三套统一金额示例、人数档、状态和功能，只比较视觉与动效。默认展示有内容的页面；配置页可演示开关与人数档奖池，商品核销码只展示明确演示占位，不生成可用券。

## 12. 开发顺序与验收

1. 读仓库与所选原型，列清需要复用/扩展的组件及订单/核销接点，不改无关模块。
2. 开发 C 端活动/队伍/摇券/结果页面及管理端配置界面，完善加载、错误和权限降级。
3. 开发独立模块、迁移/RPC、鉴权及接口，同一任务内执行 curl 成功/失败场景和前后端匹配校验。
4. 接入订单适配、核销与订阅 outbox，同一任务内验证真实接口和旧流程回归。
5. pnpm validate、相关构建、日志检查，提供测试证据和未完成配置，不宣称未经测试的微信真机功能成功。

必须验证：

- 两人/三人/五人队伍对应不同池，团长计入人数；最后席位并发加入只能一人成功，重复加入无副作用。
- 成团不强制统一开始，A 已开始 B 未开始互不影响；重复 start、重进、切后台不延长 30 秒。
- 0 秒边界、网络重试同 request_id 不重复发券；不同并发请求受会话行锁和 800ms 限流；30 次/10 张上限有效。
- 库存仅 1 份时多用户并发最多发 1 张；数据库故障不扣库存不发假券；全部耗尽正常提示。
- 券进入本人券包，无法读取他人 session/券，无法跨门店配置或核销。
- 三类券正确门槛/范围/封顶/有效期，商品券二维码只核销一次，指定商品分摊不可算时禁止使用。
- 下单锁券、支付消费、未支付释放、退款规则及重复回调正确；旧券、旧组队抽盲盒、果园、原营销活动回归通过。
- 普通关闭保留已成团队伍，紧急终止拒绝继续抽，已发券仍在；发布新版不改变老队规则。
- 订阅拒绝/失败仍可玩；微信真机摇动、H5 点按降级、低端机动画和退出清理均验证。

## 13. 发布与运营准备

独立 feature flag 默认关闭；先单门店灰度、小奖池、低并发验证。需要运营准备：真实奖品库存及成本、门槛和折扣、适用商品/套餐映射、有效期、活动条款和订阅模板。监控成团率、开抢率、请求成功率、发券量、核销率、库存一致性、订单优惠金额。回滚优先关闭新入口，保留新券查询/履约通道，不删除已发券或旧表。

完成时向用户说明实现范围、验证结果、微信授权/模板配置待办；任何尚未接通能力明确标注，禁止以假数据或原型模拟冒充上线功能。
