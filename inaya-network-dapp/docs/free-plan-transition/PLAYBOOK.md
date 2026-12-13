# Free-plan transition: support playbook (Phase E)

For the period 13 Dec 2026 – 31 Jan 2027. Free access ends **31 Dec 2026**; paid packages from **1 Jan 2027**.
Replies go from contact@inayanetwork.com. Every reply below is a draft for a person to send, not an automatic message.

> Do not promise discounts, extensions, refunds or exceptions. If a customer asks for one, say you will check and
> escalate to the founder. Exceptions are recorded in the admin report (**Exempt**, with a reason) and nowhere else.

## 1. Who owns what

| Role | Owner | Where they work |
|---|---|---|
| First-line customer questions | **Founder (Talha) until an Account Manager is hired** (confirmed 13 Dec 2026) | contact@inayanetwork.com inbox, Customers folder |
| Billing and payment issues | Founder | /admin/billing (requests, payment links, activation) and /admin/licenses |
| Technical issues | Founder, with Claude Code for fixes | Support tickets, Vercel logs |
| Exceptions and extra time | Founder only | /admin/free-plan-transition → **Exempt** (reason required, audited) |

## 2. Daily routine (10 minutes)

1. Open **/admin/free-plan-transition**. Read the line *Conversion since 13 Dec*: converted, still unpaid, **pending admin action**.
2. Filter **Category = review**. Each row says why:
   - `activation_request_pending` → go to /admin/billing and activate (only once the money is in the account) or decline;
   - `license_awaiting_first_payment` → check the bank or NayaPay statement, then confirm the payment in /admin/licenses;
   - `card_subscription_past_due` → contact the customer;
   - `missing_contact_email` / `invalid_contact_email` / `shared_contact_email` → find the right contact before any notice goes out.
3. In /admin/billing, match each incoming payment to **one** request by its reference. The system refuses a reference that has
   already been used, and refuses a second activation of the same request.
4. Customers who need onboarding help: filter **Segment = High-touch** or **Not activated**, and offer a walkthrough (section 4).
5. When a customer tells you why they will not pay, press **Reason** on their row and choose one: price, not_using_yet,
   missing_feature, payment_method, needs_more_time, closed_business, other. The counts appear at the top of the page.

**Never activate from a screenshot or a "we have paid" message.** Activate only when the payment shows in the NayaPay,
bank or Payoneer statement. If the amount is different, or the payment is partial or unclear, leave the request pending
and reply to the customer (template F).

## 3. Answers to common questions

**A. Which package should I choose?**
> Thank you for asking. The packages and their prices in your currency are on your Billing page: open Inaya, go to
> **Billing**. Starter suits a small team that needs the basics. Professional adds the wider business tools most growing
> companies use. Business and Enterprise are for larger teams that need more control and support. If you tell us how many
> people use Inaya and what you use it for, we will suggest one.

**B. How do I pay?**
> On the Billing page choose your package and press **Request activation**. You will see how to pay:
> in Pakistan by NayaPay or local bank transfer in PKR; elsewhere by bank transfer in USD, EUR or GBP. After paying,
> email us your company name and the payment reference, so we can match your payment. We activate your package as soon
> as the payment reaches us.

**C. Can I pay in USD, EUR or GBP?**
> Yes. Companies outside Pakistan can pay in USD, EUR or GBP by bank transfer; the Billing page shows the price in your
> currency. If you prefer to pay by card, reply to this email and we will send you a secure payment link for your package.

*(Internal: only the USD route has been live-tested by the founder. EUR, GBP and card links are built and tested in the
sandbox but not yet live-verified: watch the first real payment of each closely.)*

**D. How do I activate my account?**
> Choose a package on the Billing page and press **Request activation**, then make the payment. Your package becomes active
> once we have received the payment; you will get an email saying "Your Inaya package is active" with the date it is paid until.

**E. How do I export my data?**
> You can download all your company data at any time: open Inaya, go to **Billing**, then **Download company data**.
> Only the owner or an admin of the company can do this.

**F. I have paid but my package is not active.**
> Sorry for the wait. Please send us the payment reference, the amount, the date and the account you paid from. We will
> match it against our statement and activate your package as soon as we can confirm it. Please do not pay a second time.

*(Internal: escalate to the founder the same day. Look the reference up in /admin/licenses; a reference already used for
another company means a mistake on one side; never activate twice.)*

**G. What happens if I do not choose a package by 31 December?** *(founder decision, 13 Dec 2026)*
> From 1 January 2027, until a package is paid for, your workspace is limited to Billing, Help & Support and downloading
> your company data. Nothing is deleted: everything comes back as soon as your package is active. You can choose and pay
> from Billing at any time, including after 1 January.

## 4. Product walkthroughs

Offer a 20-minute call to High-touch and Not-activated companies that reply. Book it by email reply (no booking tool is set
up). Record the outcome with **Reason** if they decide not to continue.

## 5. Transition-period report

The admin page is the report. It is live from the database each time it opens, and **Download CSV** gives the same data with
these columns: category and why, segment, activity, requested package, currency, payment method, license status, paid date,
pending admin action, last notice and date, suppressed, and the reason for not paying.

Definitions:
- **Converted** = a verified payment confirmed in the License Manager, with the package active, dated 13 Dec 2026 or later.
  A package request, an invoice or a payment link is **not** a conversion.
- **Conversion rate** = converted ÷ (converted + companies still eligible or in review).
- **Pending admin action** = a request waiting to be activated or declined, or a license waiting for its first payment.

## White-label

White-label (removing "Powered by Inaya Network") stays **Enterprise only** (founder, 13 Dec 2026). No new add-on price.
