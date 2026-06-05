import emailUtils from '../utils/email-utils';
import { settingConst } from '../const/entity-const';

const aiService = {
	extractCandidates(text) {
		const matches = new Set();

		const patterns = [
			/\b\d{4,8}\b/g,
			/\b(?=.*\d)[A-Z0-9]{4,8}\b/gi
		];

		for (const pattern of patterns) {
			const found = text.match(pattern) || [];
			found.forEach(code => matches.add(code));
		}

		return [...matches].slice(0, 20);
	},

	async extractCode(c, email, options = {}) {
		if (!this.shouldExtractCode(options.aiCode, options.aiCodeFilter, email)) {
			return '';
		}

		const ai = c.env.ai;

		try {
			const subject = email.subject || '';
			const fromEmail = email.from?.address || '';
			const fromName = email.from?.name || '';

			const text = emailUtils.formatText(email.text || '');
			const htmlText = emailUtils.htmlToText(email.html || '');
			const body = (htmlText || text)
				.replace(/\s+/g, ' ')
				.slice(0, 6000);

			if (!subject && !body) {
				return '';
			}

			const searchText = `${subject}\n${body}`;
			const candidates = this.extractCandidates(searchText);

			const lowerText = searchText.toLowerCase();

			const otpKeywords = [
				'otp',
				'one-time password',
				'one time password',
				'verification code',
				'verify code',
				'verification number',
				'security code',
				'security number',
				'login code',
				'signin code',
				'sign-in code',
				'authentication code',
				'auth code',
				'auth number',
				'confirmation code',
				'confirm code',
				'activation code',
				'activate code',
				'access code',
				'passcode',
				'pin',
				'pin code',
				'2fa code',
				'mfa code',

				'验证码',
				'驗證碼',
				'認証コード',
				'確認コード',
				'인증번호',
				'인증 코드',
				'코드',
				'kode verifikasi',
				'kode otp',
				'รหัสยืนยัน',
				'รหัสตรวจสอบ',
				'رمز التحقق',
				'كود التحقق',
				'رمز التأكيد',
				'код подтверждения',
				'код проверки',
				'کد تایید'
			];

			// Skip AI if extremely obvious
			if (
				candidates.length === 1 &&
				otpKeywords.some(keyword => lowerText.includes(keyword.toLowerCase()))
			) {
				return candidates[0];
			}

			const result = await ai.run(
				c.env.ai_model || '@cf/meta/llama-3.1-8b-instruct',
				{
					messages: [
						{
							role: 'system',
							content: `
You extract verification codes from emails.

Return ONLY valid JSON:
{"code":"123456"}

Rules:
- Detect OTPs, verification/authentication/login/security/confirmation/activation codes in any language.
- Use the provided candidate codes when possible.
- Prefer codes mentioned near verification or authentication related text.
- Ignore order IDs, invoice numbers, tracking numbers, phone numbers, timestamps, account numbers, reference IDs and similar identifiers.
- Code must be 1-8 characters (numbers and/or letters) with no spaces.
- If no valid code exists, return: {"code":""}
- Do NOT explain.
`
						},
						{
							role: 'user',
							content: `
Sender Name: ${fromName}
Sender Email: ${fromEmail}

Candidate Codes:
${candidates.length ? candidates.join(', ') : '(none)'}

Subject:
${subject}

Body:
${body}
`
						}
					],
					temperature: 0,
					max_tokens: 32
				}
			);

			const content =
				typeof result === 'string'
					? result
					: result?.response || '';

			const json = JSON.parse(content);

			if (typeof json.code !== 'string') {
				return '';
			}

			if (
				json.code.length > 8 ||
				/\s/.test(json.code)
			) {
				return '';
			}

			// Prevent hallucinated codes
			if (
				json.code &&
				candidates.length > 0 &&
				!candidates.includes(json.code)
			) {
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

		const filterList = aiCodeFilterStr
			? aiCodeFilterStr
					.split(',')
					.map(item => item.trim().toLowerCase())
					.filter(Boolean)
			: [];

		if (filterList.length === 0) {
			return true;
		}

		const fromEmail = (email.from?.address || '')
			.trim()
			.toLowerCase();

		const fromDomain = emailUtils
			.getDomain(fromEmail)
			.toLowerCase();

		return filterList.some(
			item => item === fromEmail || item === fromDomain
		);
	}
};

export default aiService;