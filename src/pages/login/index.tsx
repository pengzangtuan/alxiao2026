import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Image } from '@tarojs/components';
import Taro, { useLoad } from '@tarojs/taro';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Network } from '@/network';
import { uploadMiniAppImage } from '@/lib/upload-image';
import { consumeLoginRedirect } from '@/utils/login-redirect';
import { ChevronLeft, Camera, Phone, Lock, User, Eye, EyeOff } from 'lucide-react-taro';
import './index.css';

type UserRole = 'platform_admin' | 'merchant_admin' | 'user';

interface LoginUser {
  id?: string;
  user_id?: string;
  username?: string;
  nick_name: string;
  phone: string;
  role: UserRole;
  role_code: number;
  merchant_id: string | null;
  open_id?: string | null;
  avatar_url?: string | null;
  token?: string;
}

interface ApiResponse<T> {
  code: number;
  msg: string;
  data: T;
}

/** 微信/系统占位昵称：不算用户真实资料，登录时不会覆盖真实昵称 */
const isPlaceholderNick = (nick?: string | null) => {
  const n = String(nick || '').trim();
  if (!n) return true;
  return /^微信用户/.test(n) || /^邻居/.test(n) || /^匿名用户/.test(n) || n === '用户';
};

/** 资料是否缺失：缺头像或缺真实昵称时，首次登录引导授权微信头像昵称 */
const isProfileIncomplete = (user?: LoginUser | null) => {
  if (!user) return false;
  return isPlaceholderNick(user.nick_name) || !user.avatar_url;
};

const LoginPage: React.FC = () => {
  const isMiniApp = Taro.getEnv() === Taro.ENV_TYPE.WEAPP;

  // 视图：select = 登录方式选择（简洁首页），password = 手机号密码登录，merchant = 商家登录
  const [view, setView] = useState<'select' | 'password' | 'merchant'>('select');
  const [agreed, setAgreed] = useState(false);

  // 商家入驻引导弹窗（拉取客服配置展示二维码）
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollQr, setEnrollQr] = useState('');
  const [enrollLoading, setEnrollLoading] = useState(false);

  // 密码登录
  const [pwdPhone, setPwdPhone] = useState('');
  const [password, setPassword] = useState('');
  const [pwdNickName, setPwdNickName] = useState('');

  const [loading, setLoading] = useState(false);

  // 登录成功后的资料完善弹窗（微信头像 + 昵称）
  const [profileDialogOpen, setProfileDialogOpen] = useState(false);
  const [wxAvatar, setWxAvatar] = useState(''); // 已上传到 TOS 的头像 URL
  const [wxAvatarLocal, setWxAvatarLocal] = useState(''); // chooseAvatar 返回的本地临时路径（预览用）
  const [wxNickname, setWxNickname] = useState('');
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const finishedRef = useRef(false);
  // 从消消乐等营销模块跳来时的登录提示
  const [loginHint, setLoginHint] = useState('');

  // ===== 登录输入交互动画（纯视觉，不影响功能）=====
  // 每个输入框的聚焦态 key：'phone' | 'password'（浮动标签）
  const [focusedField, setFocusedField] = useState('');
  // 校验失败后抖动的字段：'phone' | 'password'
  const [shakeField, setShakeField] = useState('');
  // 密码可见切换（小眼睛）
  const [showPassword, setShowPassword] = useState(false);
  // 字段级错误文案（从输入框下方滑出）
  const [phoneError, setPhoneError] = useState('');
  const [passwordError, setPasswordError] = useState('');

  /** 触发某字段抖动 + 下方滑出错误提示（约 0.45s 后自动复位抖动状态） */
  const triggerShake = (field: 'phone' | 'password', message: string) => {
    if (field === 'phone') setPhoneError(message);
    else setPasswordError(message);
    setShakeField(field);
    setTimeout(() => setShakeField(''), 450);
  };

  useLoad(() => {
    // 检查是否从消消乐等营销模块跳来，显示引导提示
    try {
      const raw = Taro.getStorageSync('login_redirect');
      if (raw) {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const url = String(parsed?.url || '');
        if (url.includes('match-game')) {
          setLoginHint('需要登录后才能参与消消乐游戏，领取奖励');
        }
      }
    } catch {
      // ignore
    }
  });

  /** 登录流程收尾：优先回到登录前浏览的页面，否则进「我的」（防重入） */
  const finishLogin = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const redirect = consumeLoginRedirect();
    Taro.showToast({ title: '登录成功', icon: 'success' });
    setTimeout(() => {
      if (redirect) {
        // 回跳登录前页面（含参数），失败再兜底到「我的」
        Taro.reLaunch({ url: redirect }).catch(() => {
          Taro.reLaunch({ url: '/pages/user-center/index' });
        });
        return;
      }
      Taro.reLaunch({ url: '/pages/user-center/index' });
    }, 500);
  };

  /** chooseAvatar 回调：拿到微信头像临时路径后立即上传 TOS */
  const handleChooseAvatar = async (e: { detail?: { avatarUrl?: string } }) => {
    const localPath = e.detail?.avatarUrl;
    console.log('[Login] chooseAvatar:', localPath);
    if (!localPath) return;
    setWxAvatarLocal(localPath);
    setAvatarUploading(true);
    try {
      // 优先 uploadFile 直传，失败自动降级 base64 通道（绕开真机域名白名单限制）
      const { url, errorMsg } = await uploadMiniAppImage(localPath);
      if (url) {
        setWxAvatar(url);
      } else {
        Taro.showToast({ title: errorMsg || '头像上传失败，可稍后再试', icon: 'none' });
      }
    } catch (err) {
      console.error('[Login] avatar upload error:', err);
      Taro.showToast({ title: '头像上传失败，可稍后再试', icon: 'none' });
    } finally {
      setAvatarUploading(false);
    }
  };

  /** 保存头像昵称到用户资料并收尾登录 */
  const handleSaveProfile = async () => {
    if (savingProfile || avatarUploading) return;
    const userId = Taro.getStorageSync('user_id');
    const nickname = wxNickname.trim();
    // 首次登录要求授权微信昵称+头像：昵称必填（微信键盘上方可一键填入）
    if (isPlaceholderNick(nickname)) {
      Taro.showToast({ title: '请点昵称输入框，选择微信昵称', icon: 'none' });
      return;
    }
    if (!wxAvatar) {
      Taro.showToast({ title: '请点圆圈选择微信头像，或点下方暂不设置', icon: 'none' });
      return;
    }
    setSavingProfile(true);
    try {
      const body: Record<string, string> = { nick_name: nickname, avatar_url: wxAvatar };
      const res = await Network.request({ url: `/api/users/${userId}`, method: 'PUT', data: body });
      console.log('[Login] update profile response:', res.data);
      const rbody = res.data as { code?: number };
      if (rbody?.code === 200) {
        Taro.setStorageSync('nick_name', nickname);
        Taro.setStorageSync('avatar_url', wxAvatar);
      } else {
        Taro.showToast({ title: '资料保存失败，可稍后在个人中心修改', icon: 'none' });
      }
    } catch (err) {
      console.error('[Login] update profile error:', err);
      Taro.showToast({ title: '资料保存失败，可稍后在个人中心修改', icon: 'none' });
    } finally {
      setSavingProfile(false);
    }
    finishLogin();
  };

  /** 写入本地登录态，返回用户主键（失败返回空串） */
  const persistLogin = (user?: LoginUser | null): string => {
    // 后端返回的用户主键为 user_id（supabase snake_case），兼容 id 字段
    const userId = user?.user_id || user?.id || '';
    if (!user || !userId) {
      Taro.showToast({ title: '登录响应异常', icon: 'none' });
      return '';
    }
    Taro.setStorageSync('is_logged_in', true);
    Taro.setStorageSync('user_id', userId);
    Taro.setStorageSync('auth_token', user.token || '');
    Taro.setStorageSync('login_via', 'page');
    Taro.setStorageSync('user_role', user.role);
    Taro.setStorageSync('role_code', user.role_code);
    Taro.setStorageSync('merchant_id', user.merchant_id || '');
    Taro.setStorageSync('user_phone', user.phone || '');
    Taro.setStorageSync('nick_name', user.nick_name || '');
    Taro.setStorageSync('avatar_url', user.avatar_url || '');
    return userId;
  };

  const handleResponse = (res: { data: ApiResponse<LoginUser> }, options?: { skipProfileGuide?: boolean }) => {
    console.log('[Login] response raw data:', res.data);
    const body = res.data;
    if (body.code === 200) {
      const user = body.data;
      const userId = persistLogin(user);
      if (!userId) return;

      // 资料缺失（无头像 / 无昵称 / 仍是微信占位昵称）时，引导一次授权微信头像昵称
      // 仅微信一键登录触发；密码登录直接进入个人中心，资料可在个人中心自行编辑
      const needProfile = !options?.skipProfileGuide && isMiniApp && isProfileIncomplete(user);
      if (needProfile) {
        // 预填已有内容：占位昵称不预填，真实昵称与头像保留给用户确认
        setWxNickname(isPlaceholderNick(user.nick_name) ? '' : String(user.nick_name));
        setWxAvatar(user.avatar_url || '');
        setWxAvatarLocal(user.avatar_url || '');
        setProfileDialogOpen(true);
        return;
      }
      finishLogin();
    } else {
      // 透传后端真实错误（NestJS HTTP 错误返回 message 字段，业务信封返回 msg 字段）
      const errMsg = body?.msg || (body as { message?: string })?.message || '登录失败';
      Taro.showToast({ title: String(errMsg).slice(0, 30), icon: 'none' });
    }
  };

  // ===== 微信一键登录：getPhoneNumber 授权（拒绝时降级为纯 code 静默登录）=====
  const handleWxOneTap = async (e: { detail?: { code?: string; errMsg?: string } }) => {
    if (!agreed) {
      Taro.showToast({ title: '请先勾选并同意协议', icon: 'none' });
      return;
    }
    const phoneCode = e?.detail?.code;
    console.log(
      '[Login] getPhoneNumber 回调:',
      phoneCode ? '已授权手机号' : `未授权（${e?.detail?.errMsg || '未知'}），降级静默登录`
    );
    setLoading(true);
    try {
      const wxLoginRes = await Taro.login();
      if (!wxLoginRes.code) {
        throw new Error('未获取到微信登录凭证');
      }
      const res = await Network.request({
        url: '/api/users/login/wechat',
        method: 'POST',
        data: {
          code: wxLoginRes.code,
          phone_code: phoneCode || undefined
        }
      });
      handleResponse(res);
    } catch (err) {
      console.error('[Login] wx login error:', err);
      const errMsg =
        (err as { data?: { message?: string } })?.data?.message ||
        (err as Error)?.message ||
        '微信登录失败，请重试';
      Taro.showToast({ title: errMsg, icon: 'none' });
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordLogin = async () => {
    if (!agreed) {
      Taro.showToast({ title: '请先勾选并同意协议', icon: 'none' });
      return;
    }
    if (!pwdPhone.trim()) {
      Taro.showToast({ title: '请输入手机号', icon: 'none' });
      return;
    }
    if (!/^1\d{10}$/.test(pwdPhone.trim())) {
      Taro.showToast({ title: '手机号格式不正确', icon: 'none' });
      return;
    }
    if (!password) {
      Taro.showToast({ title: '请输入密码', icon: 'none' });
      return;
    }
    if (password.length < 6) {
      Taro.showToast({ title: '密码至少6位', icon: 'none' });
      return;
    }
    setLoading(true);
    try {
      const res = await Network.request({
        url: '/api/users/login/password',
        method: 'POST',
        data: {
          phone: pwdPhone.trim(),
          password,
          nick_name: pwdNickName.trim() || undefined
        }
      });
      handleResponse(res, { skipProfileGuide: true });
    } catch (e) {
      console.error('[Login] password login error:', e);
      const errMsg = (e as { data?: { message?: string } })?.data?.message || '登录失败，请重试';
      Taro.showToast({ title: errMsg, icon: 'none' });
    } finally {
      setLoading(false);
    }
  };

  // ===== 商家登录 / 入驻 =====
  /** 商家身份判断：role_code 1=商家、2=平台管理员，或已绑定门店 */
  const isMerchantRole = (roleCode?: number | string, merchantId?: string | number | null) => {
    const code = Number(roleCode);
    return code === 1 || code === 2 || !!merchantId;
  };

  /** 入驻引导弹窗：拉取客服配置里的二维码与文案 */
  const openEnrollDialog = async () => {
    setEnrollOpen(true);
    if (enrollQr) return;
    setEnrollLoading(true);
    try {
      const res = await Network.request({ url: '/api/customer-service/config' });
      console.log('[Login] customer-service config:', res.data);
      const cfg = (((res.data as { data?: unknown })?.data ?? res.data) || {}) as {
        qrcode_url?: string;
        welcome_text?: string;
      };
      if (cfg.qrcode_url) setEnrollQr(cfg.qrcode_url);
    } catch (e) {
      console.error('[Login] load customer-service config error:', e);
    } finally {
      setEnrollLoading(false);
    }
  };

  /** 次按钮入口：已登录且有商家权限直接进后台，否则进商家登录 / 入驻引导 */
  const handleMerchantEntry = async () => {
    const loggedIn = Taro.getStorageSync('is_logged_in');
    const uid = Taro.getStorageSync('user_id');
    const roleCode = Taro.getStorageSync('role_code');
    const merchantId = Taro.getStorageSync('merchant_id');
    console.log('[Login] 商家入口:', { loggedIn, uid, roleCode, merchantId });

    if (!loggedIn || !uid) {
      setView('merchant');
      return;
    }
    if (isMerchantRole(roleCode, merchantId)) {
      Taro.navigateTo({ url: '/pages/admin/index' });
      return;
    }
    // 本地缓存可能过期，向后端再确认一次权限
    try {
      const res = await Network.request({ url: `/api/users/${uid}/permissions` });
      console.log('[Login] permissions:', res.data);
      const perms = (((res.data as { data?: unknown })?.data ?? res.data) || {}) as {
        can_access_admin?: boolean;
      };
      if (perms.can_access_admin) {
        Taro.navigateTo({ url: '/pages/admin/index' });
        return;
      }
    } catch (e) {
      console.error('[Login] load permissions error:', e);
    }
    openEnrollDialog();
  };

  /** 商家登录：手机号 + 密码，校验商家身份后直进后台 */
  const handleMerchantLogin = async () => {
    // 校验失败时同步触发输入框抖动 + 下方错误滑出（校验规则与提示不变）
    let firstError: 'phone' | 'password' | null = null;
    if (!agreed) {
      Taro.showToast({ title: '请先勾选并同意协议', icon: 'none' });
    } else if (!/^1\d{10}$/.test(pwdPhone.trim())) {
      triggerShake('phone', '请输入正确的11位手机号');
      firstError = 'phone';
    } else if (!password || password.length < 6) {
      triggerShake('password', '请输入至少6位密码');
      firstError = 'password';
    }
    if (!agreed || firstError) {
      if (!agreed) return;
      return;
    }
    setLoading(true);
    try {
      const res = await Network.request({
        url: '/api/users/login/password',
        method: 'POST',
        data: { phone: pwdPhone.trim(), password }
      });
      console.log('[Login] merchant login response:', res.data);
      const body = res.data as ApiResponse<LoginUser>;
      if (body?.code !== 200 || !body.data) {
        // 兼容业务信封 msg 与 NestJS 错误体的 message（如「密码错误」）
        const errMsg =
          (body as { msg?: string })?.msg || (body as { message?: string })?.message || '登录失败，请重试';
        Taro.showToast({ title: String(errMsg).slice(0, 30), icon: 'none' });
        return;
      }
      const user = body.data;
      if (!isMerchantRole(user.role_code, user.merchant_id)) {
        Taro.showToast({ title: '该账号未开通商家权限', icon: 'none' });
        setTimeout(() => {
          openEnrollDialog();
        }, 600);
        return;
      }
      if (!persistLogin(user)) return;
      Taro.showToast({ title: '登录成功', icon: 'success' });
      setTimeout(() => {
        Taro.reLaunch({ url: '/pages/admin/index' });
      }, 500);
    } catch (e) {
      console.error('[Login] merchant login error:', e);
      const errMsg = (e as { data?: { message?: string } })?.data?.message || '登录失败，请重试';
      Taro.showToast({ title: errMsg, icon: 'none' });
    } finally {
      setLoading(false);
    }
  };

  // 勾选协议：点击立即给出 toast 反馈（真机上可直接确认点击是否生效），颜色用内联样式确保选中态 100% 可见
  const toggleAgreed = () => {
    const next = !agreed;
    setAgreed(next);
    console.log('[Login] toggleAgreed ->', next);
    Taro.showToast({ title: next ? '已同意协议' : '已取消勾选', icon: 'none', duration: 600 });
  };

  // 协议链接跳转
  const openProtocol = (url: string) => {
    Taro.navigateTo({ url });
  };

  // 视图切换时同步导航栏标题：商家登录视图导航栏显示「商家登录」
  useEffect(() => {
    Taro.setNavigationBarTitle({ title: view === 'merchant' ? '商家登录' : '登录' }).catch(() => {});
  }, [view]);

  // 带图标输入框（白底淡红边框 + 深色文字，输入内容清晰可见）
  // 新增纯视觉交互：聚焦浮动标签、校验失败抖动+错误滑出、密码小眼睛
  const renderField = (
    icon: React.ReactNode,
    placeholder: string,
    value: string,
    onChange: (v: string) => void,
    options?: { password?: boolean; number?: boolean; maxLength?: number; field?: 'phone' | 'password'; error?: string }
  ) => {
    const field = options?.field;
    const isFocused = !!field && focusedField === field;
    const isShaking = !!field && shakeField === field;
    const hasError = !!(field && options?.error);
    const hasValue = String(value).length > 0;
    // 浮动标签：聚焦或已有内容时上移缩小
    const floated = isFocused || hasValue;
    const errorText = field ? options?.error || '' : '';

    return (
      <View className={`login-field-group relative ${field ? 'pt-5' : ''}`}>
        {/* 浮动标签：聚焦或有内容时上移到输入框外面（框外上方） */}
        {field && (
          <Text
            className="absolute pointer-events-none login-field-float"
            style={{
              left: '18px',
              right: '18px',
              top: floated ? '0px' : '12px',
              fontSize: floated ? '11px' : '13px',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              color: hasError ? '#FF4757' : '#FF8A5C',
              fontWeight: 600,
              opacity: floated ? 1 : 0,
              transition: 'all 0.24s cubic-bezier(0.34, 1.2, 0.5, 1)'
            }}
          >
            {placeholder}
          </Text>
        )}
        <View
          className={`login-field-wrap relative h-12 rounded-full border-2 bg-white ${isShaking ? 'login-field-shake' : ''}`}
          style={{
            borderColor: hasError ? '#FF4757' : isFocused ? '#FF4757' : '#FFD6DC',
            boxShadow: isFocused ? '0 0 0 3px rgba(255, 71, 87, 0.12)' : 'none'
          }}
        >
          {icon && (
            <View className="absolute left-4 top-0 h-12 flex items-center">
              {icon}
            </View>
          )}
          <View
            className="flex items-center h-full"
            style={{ paddingLeft: field ? '44px' : undefined, paddingRight: options?.password ? '48px' : undefined }}
          >
            <Input
              className="login-field-native flex-1 h-full text-base text-gray-900"
              placeholderClass="text-gray-400"
              placeholder={floated ? '' : placeholder}
              password={options?.password ? !showPassword : undefined}
              type={options?.number ? 'number' : 'text'}
              maxlength={options?.maxLength}
              value={value}
              onInput={(e) => onChange(e.detail.value)}
              onFocus={() => field && setFocusedField(field)}
              onBlur={() => field && setFocusedField((prev) => (prev === field ? '' : prev))}
            />
          </View>
          {/* 密码小眼睛 */}
          {options?.password && (
            <View
              className="absolute right-3 top-0 h-12 flex items-center justify-center px-1"
              onClick={() => setShowPassword((prev) => !prev)}
              style={{ zIndex: 2 }}
            >
              {showPassword ? (
                <Eye size={18} color="#9ca3af" />
              ) : (
                <EyeOff size={18} color="#9ca3af" />
              )}
            </View>
          )}
        </View>
        {/* 错误提示：从下方滑出 */}
        {field && (
          <View
            className="overflow-hidden"
            style={{
              maxHeight: hasError ? '22px' : '0px',
              opacity: hasError ? 1 : 0,
              transition: 'all 0.25s cubic-bezier(0.34, 1.2, 0.5, 1)'
            }}
          >
            <Text className="block text-xs pl-4 pt-1" style={{ color: '#FF4757' }}>
              {errorText}
            </Text>
          </View>
        )}
      </View>
    );
  };

  // 协议勾选（各视图复用）：整条可点，直接 JSX + 内联颜色，规避小程序端类名转义与组件边界事件问题
  const renderAgreement = (suffix?: string, marginClass = 'mt-8') => (
    <View className={`${marginClass} px-6 py-3 flex flex-row items-center justify-center`} onClick={toggleAgreed}>
      <View
        className="h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0 mr-2"
        style={{
          backgroundColor: agreed ? '#FF4757' : '#ffffff',
          borderColor: agreed ? '#FF4757' : '#d1d5db'
        }}
      >
        {agreed && <Text className="text-xs text-white leading-none">✓</Text>}
      </View>
      <View className="flex-1 flex flex-row flex-wrap items-center">
        <Text className="text-xs text-gray-500 leading-5">我已阅读并同意</Text>
        <View
          className="shrink-0"
          onClick={(e) => {
            e.stopPropagation();
            openProtocol('/pages/agreement/index');
          }}
        >
          <Text className="text-xs text-[#FF4757] leading-5">《用户服务协议》</Text>
        </View>
        <Text className="text-xs text-gray-500 leading-5">、</Text>
        <View
          className="shrink-0"
          onClick={(e) => {
            e.stopPropagation();
            openProtocol('/pages/privacy/index');
          }}
        >
          <Text className="text-xs text-[#FF4757] leading-5">《隐私政策》</Text>
        </View>
        {!!suffix && <Text className="text-xs text-gray-500 leading-5">{suffix}</Text>}
      </View>
    </View>
  );

  // 入驻引导弹窗（商家登录视图 / 首页都可弹出）
  const enrollDialog = (
    <Dialog open={enrollOpen} onOpenChange={setEnrollOpen}>
      <DialogContent className="rounded-3xl border-0 bg-white p-6">
        <View className="flex flex-col items-center w-full">
          <Text className="block text-lg font-bold text-gray-900 text-center">申请商家入驻</Text>
          <Text className="block text-xs text-gray-400 text-center mt-2 leading-5">
            商家账号由平台运营开通，扫码添加客服提交入驻资料
          </Text>

          <View className="mt-5 mb-2 flex flex-col items-center">
            {enrollQr ? (
              <View className="rounded-2xl overflow-hidden bg-white p-2 border border-gray-100">
                <Image
                  src={enrollQr}
                  className="w-40 h-40"
                  mode="aspectFit"
                  showMenuByLongpress
                  onClick={() => {
                    // 兜底：点开大图后长按同样可识别二维码
                    Taro.previewImage({ urls: [enrollQr], current: enrollQr });
                  }}
                />
              </View>
            ) : (
              <View className="w-40 h-40 rounded-2xl bg-[#FFF0F2] flex items-center justify-center">
                <Text className="block text-xs text-gray-400 text-center px-4">
                  {enrollLoading ? '客服二维码加载中...' : '请联系平台运营开通商家账号'}
                </Text>
              </View>
            )}
            {!!enrollQr && (
              <Text className="block text-xs text-gray-400 text-center mt-2">
                长按识别二维码添加企业客服微信
              </Text>
            )}
          </View>

          <Button
            className="w-full h-12 rounded-full text-base font-semibold text-white border-0 mt-4"
            style={{ background: 'linear-gradient(135deg, #FF4757 0%, #FF8A5C 100%)' }}
            onClick={() => setEnrollOpen(false)}
          >
            我知道了
          </Button>
          <Text
            className="block text-xs text-gray-400 text-center mt-3"
            onClick={() => {
              setEnrollOpen(false);
              setView('merchant');
            }}
          >
            已有商家账号，去商家登录
          </Text>
        </View>
      </DialogContent>
    </Dialog>
  );

  // ===== 视图三：商家登录（手机号 + 密码）=====
  if (view === 'merchant') {
    return (
      <View className="login-page-root flex flex-col relative" style={{ background: 'linear-gradient(180deg, #FFE6EA 0%, #FFF8F9 40%, #FFFFFF 100%)' }}>
        {/* 说明（标题由顶部导航栏展示，去掉页内重复的返回标题行） */}
        <View className="px-8 mt-8">
          <Text className="block text-base font-semibold text-gray-900">商家账号由平台运营开通</Text>
          <Text className="block text-sm text-gray-400 leading-6 mt-2">
            使用开通时登记的手机号登录，登录后进入商家后台
          </Text>
        </View>

        {/* 表单 */}
        <View className="px-8 mt-6 flex flex-col gap-4">
          {renderField(
            <Phone size={18} color="#FF4757" />,
            '商家手机号',
            pwdPhone,
            (v) => {
              setPwdPhone(v);
              if (phoneError) setPhoneError('');
            },
            { number: true, maxLength: 11, field: 'phone', error: phoneError }
          )}
          {renderField(
            <Lock size={18} color="#FF4757" />,
            '登录密码（至少6位）',
            password,
            (v) => {
              setPassword(v);
              if (passwordError) setPasswordError('');
            },
            { password: true, field: 'password', error: passwordError }
          )}

          <Button
            className="w-full h-12 rounded-full text-base font-semibold border-0 text-white mt-4"
            style={{ background: 'linear-gradient(90deg,#FF4757,#ff6b7a)', boxShadow: '0 6px 16px rgba(255,71,87,0.30)' }}
            onClick={handleMerchantLogin}
            disabled={loading}
          >
            {loading ? '登录中...' : '登录商家后台'}
          </Button>

          <View className="flex flex-row items-center justify-center mt-2" onClick={openEnrollDialog}>
            <Text className="text-xs text-gray-400">还不是商家？</Text>
            <Text className="text-xs text-[#FF4757] font-medium">申请入驻</Text>
          </View>

          <View className="flex flex-row items-center justify-center mt-1" onClick={() => setView('select')}>
            <Text className="text-xs text-gray-400">返回其他登录方式</Text>
          </View>
        </View>

        {renderAgreement(undefined, 'mt-8')}
        {enrollDialog}
      </View>
    );
  }

  // ===== 视图二：手机号密码登录 =====
  if (view === 'password') {
    return (
      <View className="login-page-root flex flex-col relative" style={{ background: 'linear-gradient(180deg, #FFE6EA 0%, #FFF8F9 40%, #FFFFFF 100%)' }}>
        {/* 顶部返回 */}
        <View className="flex flex-row items-center px-4 pt-4">
          <View className="p-2" onClick={() => setView('select')}>
            <ChevronLeft size={24} color="#1F2937" />
          </View>
          <Text className="text-lg font-semibold text-gray-900 ml-2">手机号登录</Text>
        </View>

        {/* 表单 */}
        <View className="px-8 mt-8 flex flex-col gap-4">
          {renderField(
            <Phone size={18} color="#FF4757" />,
            '手机号',
            pwdPhone,
            (v) => {
              setPwdPhone(v);
              if (phoneError) setPhoneError('');
            },
            { number: true, maxLength: 11, field: 'phone', error: phoneError }
          )}
          {renderField(
            <Lock size={18} color="#FF4757" />,
            '登录密码（至少6位）',
            password,
            (v) => {
              setPassword(v);
              if (passwordError) setPasswordError('');
            },
            { password: true, field: 'password', error: passwordError }
          )}
          {renderField(
            <User size={18} color="#FF4757" />,
            '昵称（选填）',
            pwdNickName,
            setPwdNickName
          )}

          <Button
            className="w-full h-12 rounded-full text-base font-semibold border-0 text-white mt-4"
            style={{ background: 'linear-gradient(90deg,#FF4757,#ff6b7a)', boxShadow: '0 6px 16px rgba(255,71,87,0.30)' }}
            onClick={handlePasswordLogin}
            disabled={loading}
          >
            {loading ? '登录中...' : '登录 / 自动注册'}
          </Button>
        </View>

        {renderAgreement('，未注册的手机号将自动创建账号', 'mt-10')}
        {enrollDialog}
      </View>
    );
  }

  // ===== 视图一：登录方式选择（年轻活泼首页）=====
  return (
    <View className="login-page-root flex flex-col relative overflow-hidden" style={{ background: 'linear-gradient(180deg, #FFE6EA 0%, #FFF8F9 40%, #FFFFFF 100%)' }}>
      {/* 漂浮 emoji 装饰 */}
      <Text className="absolute login-float" style={{ top: '72px', left: '28px', fontSize: '24px' }}>🎈</Text>
      <Text className="absolute login-float-delay" style={{ top: '52px', right: '32px', fontSize: '22px' }}>🎉</Text>
      <Text className="absolute login-float-delay" style={{ top: '190px', right: '54px', fontSize: '18px' }}>✨</Text>
      <Text className="absolute login-float" style={{ top: '210px', left: '46px', fontSize: '20px' }}>🎁</Text>

      {/* Logo 区 */}
      <View className="flex flex-col items-center mt-24">
        <View
          className="w-24 h-24 rounded-full flex items-center justify-center login-logo-breathe"
          style={{ background: 'linear-gradient(135deg,#FF4757,#FF8A5C)' }}
        >
          <Text className="text-4xl font-bold text-white">膨</Text>
        </View>
        <Text className="block text-2xl font-bold text-gray-900 mt-4">膨胀团</Text>
        <Text className="block text-sm text-gray-400 mt-1">给生活来点小惊喜 ✨</Text>
      </View>

      {/* 从消消乐等营销模块跳来时显示登录提示 */}
      {!!loginHint && (
        <View className="mx-8 mt-4 px-4 py-3 rounded-2xl bg-[#FFF0F2]">
          <Text className="block text-sm text-[#FF4757] text-center">{loginHint}</Text>
        </View>
      )}

      {/* 登录按钮区 */}
      <View className="px-8 mt-20">
        {/* 主按钮：微信一键登录（授权手机号，拒绝也可静默登录） */}
        {isMiniApp && (
          <Button
            openType="getPhoneNumber"
            onGetPhoneNumber={handleWxOneTap}
            disabled={loading}
            className="w-full h-12 rounded-full text-base font-semibold border-0 text-white mb-4"
            style={{ background: 'linear-gradient(90deg,#FF4757,#ff6b7a)', boxShadow: '0 6px 16px rgba(255,71,87,0.30)' }}
          >
            {loading ? '登录中...' : '微信一键登录'}
          </Button>
        )}

        {/* 次按钮：商家登录 / 入驻（已登录且有商家权限直接进后台） */}
        <Button
          variant="outline"
          className="w-full h-12 rounded-full text-base font-medium border-2 border-[#FFD6DC] text-[#FF4757] bg-white"
          onClick={handleMerchantEntry}
        >
          商家登录/入驻
        </Button>

        {/* H5 端保留普通用户手机号登录入口（小程序端由微信一键登录覆盖） */}
        {!isMiniApp && (
          <View className="flex flex-row items-center justify-center mt-4" onClick={() => setView('password')}>
            <Text className="text-xs text-gray-400">我是普通用户，</Text>
            <Text className="text-xs text-[#FF4757] font-medium">手机号登录/注册</Text>
          </View>
        )}
      </View>

      {renderAgreement(undefined, 'mt-14')}
      {enrollDialog}

      {/* 登录成功后的微信资料完善弹窗（头像 + 昵称） */}
      <Dialog
        open={profileDialogOpen}
        onOpenChange={(open) => {
          if (!open) finishLogin();
        }}
      >
        <DialogContent className="rounded-3xl border-0 bg-white p-6">
          <View className="flex flex-col items-center w-full">
            <Text className="block text-lg font-bold text-gray-900 text-center">授权微信头像和昵称</Text>
            <Text className="block text-xs text-gray-400 text-center mt-1">
              只需授权一次，之后登录仅需手机号即可自动匹配
            </Text>

            {/* 微信头像选择（chooseAvatar 默认提供微信头像） */}
            <View className="mt-6 mb-5 flex flex-col items-center">
              <Button
                plain
                openType="chooseAvatar"
                onChooseAvatar={handleChooseAvatar}
                className="w-20 h-20 rounded-full p-0 border-0 bg-transparent overflow-hidden"
              >
                {wxAvatarLocal ? (
                  <Image src={wxAvatarLocal} className="w-20 h-20 rounded-full" mode="aspectFill" />
                ) : (
                  <View className="w-20 h-20 rounded-full bg-[#FFF0F2] border-2 border-dashed border-[#FFB3BD] flex items-center justify-center">
                    <Camera size={28} color="#FF4757" />
                  </View>
                )}
              </Button>
              <Text className="block text-xs text-gray-400 text-center mt-2">
                {avatarUploading ? '头像上传中...' : '点圆圈选择微信头像'}
              </Text>
            </View>

            {/* 微信昵称输入（键盘上方可一键填入微信昵称） */}
            <InputGroup className="rounded-full h-11 border-2 border-[#FFD6DC] bg-white w-full">
              <InputGroupAddon align="inline-start" className="pl-3 pr-1">
                <User size={16} color="#FF4757" />
              </InputGroupAddon>
              <InputGroupInput
                type="nickname"
                className="text-gray-900"
                placeholder="点我填写微信昵称"
                placeholderClass="text-gray-400"
                value={wxNickname}
                onInput={(e) => setWxNickname(e.detail.value)}
              />
            </InputGroup>

            <Button
              className="w-full h-12 rounded-full text-base font-semibold text-white border-0 mt-5"
              style={{ background: 'linear-gradient(135deg, #FF4757 0%, #FF8A5C 100%)' }}
              disabled={savingProfile || avatarUploading}
              onClick={handleSaveProfile}
            >
              {savingProfile ? '保存中...' : '完成'}
            </Button>
            <Text className="block text-xs text-gray-400 text-center mt-3" onClick={finishLogin}>
              暂不设置，直接登录
            </Text>
          </View>
        </DialogContent>
      </Dialog>
    </View>
  );
};

export default LoginPage;
