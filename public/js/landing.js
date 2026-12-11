import { getToken } from './api.js';
import { prefersReducedMotion } from './motion.js';

document.addEventListener('DOMContentLoaded', () => {
  if (window.lucide) {
    window.lucide.createIcons();
  }

  // Update header links if user is already logged in
  if (getToken()) {
    const loginLink = document.getElementById('nav-login-link');
    const signupLink = document.getElementById('nav-signup-link');
    if (loginLink) {
      loginLink.textContent = 'Dashboard';
      loginLink.href = '/app';
    }
    if (signupLink) {
      signupLink.textContent = 'Open Workspace';
      signupLink.href = '/app';
    }
  }

  // Initial Brand Intro Animation (once per session)
  const intro = document.getElementById('brand-intro');
  const seenIntro = sessionStorage.getItem('tf_intro_seen');
  if (intro && !seenIntro && !prefersReducedMotion()) {
    intro.classList.remove('is-hidden');
    intro.setAttribute('aria-hidden', 'false');
    sessionStorage.setItem('tf_intro_seen', '1');

    const dismissIntro = () => {
      if (intro.classList.contains('is-exiting')) return;
      intro.classList.add('is-exiting');
      setTimeout(() => {
        intro.classList.add('is-hidden');
        intro.setAttribute('aria-hidden', 'true');
      }, 450);
    };

    setTimeout(dismissIntro, 1350);
    intro.addEventListener('click', dismissIntro, { once: true });
  } else if (intro) {
    sessionStorage.setItem('tf_intro_seen', '1');
  }

  // Smooth mobile menu drawer toggle
  const menuToggle = document.getElementById('mobile-menu-toggle');
  const mobileDrawer = document.getElementById('mobile-nav-drawer');
  if (menuToggle && mobileDrawer) {
    menuToggle.addEventListener('click', () => {
      const open = mobileDrawer.classList.toggle('is-open');
      menuToggle.setAttribute('aria-expanded', String(open));
    });
    mobileDrawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        mobileDrawer.classList.remove('is-open');
        menuToggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // Automatic Dashboard Preview Slider (with Pause/Play control for WCAG 2.2.2)
  const previewTabs = Array.from(document.querySelectorAll('[data-preview-tab]'));
  const previewPanels = Array.from(document.querySelectorAll('[data-preview-panel]'));
  const autoplayBtn = document.getElementById('preview-autoplay-toggle');
  let currentTabIdx = 0;
  let isPaused = prefersReducedMotion();
  let sliderTimer = null;

  function activatePreviewSlide(index) {
    if (!previewTabs.length) return;
    currentTabIdx = (index + previewTabs.length) % previewTabs.length;
    const target = previewTabs[currentTabIdx].dataset.previewTab;

    previewTabs.forEach((t, i) => {
      const active = i === currentTabIdx;
      t.classList.toggle('is-active', active);
      t.setAttribute('aria-selected', String(active));
    });
    previewPanels.forEach((panel) => {
      panel.classList.toggle('is-active', panel.dataset.previewPanel === target);
    });
  }

  function updateAutoplayButton() {
    if (!autoplayBtn) return;
    autoplayBtn.setAttribute('aria-label', isPaused ? 'Play preview slider' : 'Pause preview slider');
    autoplayBtn.innerHTML = `<i data-lucide="${isPaused ? 'play' : 'pause'}" style="width:13px;height:13px;"></i><span>${
      isPaused ? 'Play' : 'Pause'
    }</span>`;
    if (window.lucide) window.lucide.createIcons({ nodes: [autoplayBtn] });
  }

  function startAutoSlider() {
    clearInterval(sliderTimer);
    if (isPaused || !previewTabs.length) return;
    sliderTimer = setInterval(() => {
      activatePreviewSlide(currentTabIdx + 1);
    }, 4500);
  }

  previewTabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => {
      activatePreviewSlide(idx);
      startAutoSlider();
    });
  });

  autoplayBtn?.addEventListener('click', () => {
    isPaused = !isPaused;
    updateAutoplayButton();
    if (isPaused) {
      clearInterval(sliderTimer);
    } else {
      startAutoSlider();
    }
  });

  updateAutoplayButton();
  startAutoSlider();

  // Scroll-triggered staggered section reveals
  const revealEls = document.querySelectorAll('.reveal-on-scroll');
  if (!prefersReducedMotion() && 'IntersectionObserver' in window) {
    revealEls.forEach((el) => el.classList.add('is-pending'));
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.remove('is-pending');
            entry.target.classList.add('is-revealed');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1, rootMargin: '0px 0px -24px 0px' }
    );
    revealEls.forEach((el) => observer.observe(el));
  }
});
