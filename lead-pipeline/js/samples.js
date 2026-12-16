/*
 * Sample form submissions (raw, un-normalized on purpose: odd casing, spaces, local phone formats).
 * The same four leads are hard-coded in python/pipeline.py (SAMPLE_LEADS) and used by n8n/validate.js.
 * Everything here is fictional.
 */
(function (root) {
  'use strict';
  const SAMPLES = {
    hot: {
      label: 'Hot lead',
      payload: {
        name: 'priya raman',
        email: '  Priya.Raman@KestrelFreight.co ',
        phone: '(312) 555-0147',
        company: 'Kestrel Freight',
        team_size: '51-200',
        budget: '15k-50k',
        timeline: 'asap',
        message: 'We get ~400 inbound quote requests a month through our site and HubSpot forms. Sales triages them by hand and first response takes 2 days. We want an automated pipeline: validate, score, route hot leads to reps in Slack and send a tailored auto-reply. Budget is approved (around $25k) and we need it live before our Q1 push, ideally kicking off this month.',
        website_url: '',
        source: 'website-form'
      }
    },
    warm: {
      label: 'Warm lead',
      payload: {
        name: 'Elena Duarte',
        email: 'elena@brightloomdental.com',
        phone: '+1 415 555 0188',
        company: 'Brightloom Dental Group',
        team_size: '11-50',
        budget: '5k-15k',
        timeline: '1-3m',
        message: 'We run four dental clinics. New-patient inquiries come in by web form and email, and we would like them in our CRM with automatic follow-ups.',
        website_url: '',
        source: 'website-form'
      }
    },
    low: {
      label: 'Low-budget lead',
      payload: {
        name: 'Tom Becker',
        email: 'Tom.Becker.Photo@gmail.com',
        phone: '555 0199',
        company: '',
        team_size: '1-10',
        budget: 'lt5k',
        timeline: 'exploring',
        message: 'Freelance photographer here. Looking for a simple automation that emails my invoices from Gmail and nudges clients who have not paid. Budget is tight, maybe $500. Just exploring for now.',
        website_url: '',
        source: 'website-form'
      }
    },
    spam: {
      label: 'Spam',
      payload: {
        name: 'SEO EXPERT TEAM',
        email: 'rank.boost.247@mailinator.com',
        phone: '',
        company: 'Top Rank Digital',
        team_size: '',
        budget: 'unsure',
        timeline: '',
        message: 'DEAR SIR/MADAM, WE PROVIDE GUARANTEED #1 GOOGLE RANKING WITH HIGH DA BACKLINKS!!! Visit http://cheap-seo-links.biz or http://rank-boost.biz/offer - cheap price, crypto payments accepted.',
        website_url: 'http://cheap-seo-links.biz',
        source: 'website-form'
      }
    }
  };
  if (typeof module === 'object' && module.exports) module.exports = SAMPLES;
  root.LeadSamples = SAMPLES;
})(typeof window !== 'undefined' ? window : globalThis);
