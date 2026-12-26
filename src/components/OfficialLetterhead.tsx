'use client';

import React from 'react';

export const OFFICIAL_LETTERHEAD_BLUE = '#28277E';

export const OFFICIAL_LETTERHEAD_TEXT = {
  headerHindiName: 'राष्ट्रीय अनुदेशात्मक माध्यम संस्थान',
  headerEnglishName: 'NATIONAL INSTRUCTIONAL MEDIA INSTITUTE',
  headerAutonomousHindi: 'एक स्वायत्त संस्थान/',
  headerAutonomousEnglish: '(An Autonomous Institution)',
  headerMinistryHindi: 'कौशल विकास एवं उद्यमिता मंत्रालय/',
  headerMinistryEnglish: 'Ministry of Skill Development and Entrepreneurship',
  headerGovHindi: 'भारत सरकार/',
  headerGovEnglish: 'Government of India',
  footerHindiAddress: 'सीटीआई कैंपस, गिंडी, चेन्नई - 600 032',
  footerEnglishAddress: 'Post Box No. 3142, CTI Campus, Guindy, Chennai - 600 032',
  footerOfficeHindi: 'कार्यालय/',
  footerOfficeEnglish: 'Office : 044 - 2250 0657, 044 - 2250 0248',
  footerDirectorHindi: 'निदेशक/',
  footerDirectorEnglish: 'Director : 044 - 2250 0256.',
  footerEmailHindi: 'ई-मेल/',
  footerEmailEnglish: 'E-mail : chennai-nimi@nic.in',
} as const;

export const OFFICIAL_LETTERHEAD_ASSETS = {
  nimiLogo: '/letterhead/nimi-logo.png',
  govEmblem: '/letterhead/gov-emblem.png',
  skillIndiaLogo: '/letterhead/skill-india-logo.png',
  itiLogo: '/letterhead/iti-logo.png',
  dgtLogo: '/letterhead/dgt-logo.png',
} as const;

const HEADER_FONT_FAMILY = 'Arial, "Nirmala UI", "Noto Sans Devanagari", sans-serif';

export function OfficialHeader() {
  return (
    <header
      data-testid="official-letterhead-header"
      style={{
        width: '100%',
        color: OFFICIAL_LETTERHEAD_BLUE,
        fontFamily: HEADER_FONT_FAMILY,
        fontWeight: 700,
        marginBottom: '14px',
        flexShrink: 0,
      }}
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '120px 1fr 120px',
          alignItems: 'center',
          gap: '8px',
          paddingTop: '2px',
          paddingBottom: '6px',
        }}
      >
        {/* Left: Original NIMI Logo */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={OFFICIAL_LETTERHEAD_ASSETS.nimiLogo}
            alt="NIMI Logo"
            style={{
              width: '118px',
              height: '45px',
              objectFit: 'contain',
              display: 'block',
            }}
          />
        </div>

        {/* Center: National Emblem + Bilingual Institution Header */}
        <div style={{ textAlign: 'center', lineHeight: 1.2 }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '3px' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={OFFICIAL_LETTERHEAD_ASSETS.govEmblem}
              alt="Government of India National Emblem"
              style={{
                width: '50px',
                height: '62px',
                objectFit: 'contain',
                display: 'block',
              }}
            />
          </div>
          <div style={{ fontSize: '20px', fontWeight: 700, lineHeight: 1.15, letterSpacing: '0.1px', whiteSpace: 'nowrap' }}>
            {OFFICIAL_LETTERHEAD_TEXT.headerHindiName}
          </div>
          <div style={{ fontSize: '15px', fontWeight: 700, lineHeight: 1.2, letterSpacing: '0.2px', marginTop: '1px', whiteSpace: 'nowrap' }}>
            {OFFICIAL_LETTERHEAD_TEXT.headerEnglishName}
          </div>
          <div style={{ fontSize: '12.5px', fontWeight: 700, lineHeight: 1.22, marginTop: '1px', whiteSpace: 'nowrap' }}>
            {OFFICIAL_LETTERHEAD_TEXT.headerAutonomousHindi}
            {OFFICIAL_LETTERHEAD_TEXT.headerAutonomousEnglish}
          </div>
          <div style={{ fontSize: '12.2px', fontWeight: 700, lineHeight: 1.22, whiteSpace: 'nowrap' }}>
            {OFFICIAL_LETTERHEAD_TEXT.headerMinistryHindi}
            {OFFICIAL_LETTERHEAD_TEXT.headerMinistryEnglish}
          </div>
          <div style={{ fontSize: '12.5px', fontWeight: 700, lineHeight: 1.22, whiteSpace: 'nowrap' }}>
            {OFFICIAL_LETTERHEAD_TEXT.headerGovHindi}
            {OFFICIAL_LETTERHEAD_TEXT.headerGovEnglish}
          </div>
        </div>

        {/* Right: Original Skill India Logo */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={OFFICIAL_LETTERHEAD_ASSETS.skillIndiaLogo}
            alt="Skill India Logo"
            style={{
              width: '92px',
              height: '73px',
              objectFit: 'contain',
              display: 'block',
            }}
          />
        </div>
      </div>

      {/* Official Blue Separator Line */}
      <div
        style={{
          width: '100%',
          height: '2px',
          backgroundColor: OFFICIAL_LETTERHEAD_BLUE,
          marginTop: '4px',
        }}
      />
    </header>
  );
}

export function OfficialFooter() {
  return (
    <footer
      data-testid="official-letterhead-footer"
      style={{
        width: '100%',
        color: OFFICIAL_LETTERHEAD_BLUE,
        fontFamily: HEADER_FONT_FAMILY,
        fontWeight: 700,
        marginTop: 'auto',
        paddingTop: '8px',
        flexShrink: 0,
      }}
    >
      {/* Official Blue Separator Line */}
      <div
        style={{
          width: '100%',
          height: '1.8px',
          backgroundColor: OFFICIAL_LETTERHEAD_BLUE,
          marginBottom: '8px',
        }}
      />

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '108px 1fr 108px',
          alignItems: 'center',
          gap: '8px',
        }}
      >
        {/* Left: Original Industrial Training Institute Logo */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={OFFICIAL_LETTERHEAD_ASSETS.itiLogo}
            alt="Industrial Training Institute Logo"
            style={{
              width: '96px',
              height: '50px',
              objectFit: 'contain',
              display: 'block',
            }}
          />
        </div>

        {/* Center: Bilingual Official Contact Address */}
        <div style={{ textAlign: 'center', fontSize: '11.2px', fontWeight: 700, lineHeight: 1.32 }}>
          <div>{OFFICIAL_LETTERHEAD_TEXT.footerHindiAddress}</div>
          <div>{OFFICIAL_LETTERHEAD_TEXT.footerEnglishAddress}</div>
          <div>
            {OFFICIAL_LETTERHEAD_TEXT.footerOfficeHindi}
            {OFFICIAL_LETTERHEAD_TEXT.footerOfficeEnglish}
          </div>
          <div style={{ whiteSpace: 'nowrap' }}>
            {OFFICIAL_LETTERHEAD_TEXT.footerDirectorHindi}
            {OFFICIAL_LETTERHEAD_TEXT.footerDirectorEnglish}{' '}
            {OFFICIAL_LETTERHEAD_TEXT.footerEmailHindi}
            {OFFICIAL_LETTERHEAD_TEXT.footerEmailEnglish}
          </div>
        </div>

        {/* Right: Original Directorate General of Training Logo */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={OFFICIAL_LETTERHEAD_ASSETS.dgtLogo}
            alt="Directorate General of Training Logo"
            style={{
              width: '92px',
              height: '69px',
              objectFit: 'contain',
              display: 'block',
            }}
          />
        </div>
      </div>
    </footer>
  );
}

export function OfficialLetterhead({ children }: { children: React.ReactNode }) {
  return (
    <>
      <OfficialHeader />
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        {children}
      </div>
      <OfficialFooter />
    </>
  );
}
