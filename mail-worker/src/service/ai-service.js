import emailUtils from '../utils/email-utils';
import { settingConst } from '../const/entity-const';

const aiService = {
	async extractCode(c, email, options = {}) {
		if (!this.shouldExtractCode(options.aiCode, options.aiCodeFilter, email)) {
			return '';
		}

		const ai = c.env.ai;

		try {
			const subject = email.subject || '';
			const text = emailUtils.formatText(email.text || '');
			const htmlText = emailUtils.htmlToText(email.html || '');
			const body = (htmlText || text).slice(0, 6000);

			if (!subject && !body) {
				return '';
			}

			const result = await ai.run(c.env.ai_model || '@cf/meta/llama-3.1-8b-instruct', {
				messages: [
					{
						role: 'system',
						content: `
You are an email verification code extractor.

Your task:
- Find OTPs, verification codes, login codes, one-time passwords, security codes, authentication codes, PINs, passcodes, activation codes, confirmation codes, and similar codes.
- Recognize these in ANY language.
- Examples of keywords include:
  English: verification code, security code, OTP, one-time password
  Chinese: 验证码, 验证代码
  Japanese: 認証コード, 確認コード
  Korean: 인증번호, 인증 코드
  Indonesian: kode verifikasi
  Thai: รหัสยืนยัน
  Arabic: رمز التحقق
  Russian: код подтверждения
  Hindi: सत्यापन कोड

Rules:
- Return ONLY JSON.
- Format: {"code":"123456"}
- If no verification code exists return {"code":""}
- Prefer codes explicitly described as verification/authentication/login codes.
- Ignore order numbers, invoice numbers, tracking numbers, phone numbers, timestamps, account IDs, and reference IDs.
- Code must be 1-8 characters.
- No spaces.
- Do not explain.
`
					},
					{
						role: 'user',
						content: `Subject: ${subject}\n\n${body}`
					}
				],
				temperature: 0,
				max_tokens: 32
			});

			const content = typeof result === 'string' ? result : result?.response || '';
			const json = JSON.parse(content);
			if (typeof json.code !== 'string') {
				return '';
			}

			if (json.code.length > 8 || /\s/.test(json.code)) {
				return '';
			}

			return json.code;
		} catch (e) {
			console.error('验证码提取失败: ', e);
			return '';
		}
	},

	shouldExtractCode(aiCode, aiCodeFilterStr, email) {
		if (aiCode !== settingConst.aiCode.OPEN) {
			return false;
		}

		const filterList = aiCodeFilterStr ? aiCodeFilterStr.split(',').map(item => item.trim().toLowerCase()).filter(Boolean) : [];

		if (filterList.length === 0) {
			return true;
		}

		const fromEmail = (email.from?.address || '').trim().toLowerCase();
		const fromDomain = emailUtils.getDomain(fromEmail).toLowerCase();

		return filterList.some(item => item === fromEmail || item === fromDomain);
	}
};

export default aiService;
