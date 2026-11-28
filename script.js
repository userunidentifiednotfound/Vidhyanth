/* ==========================================================================
   Vidhyanth — interactions
   Plain JavaScript. No frameworks, no dependencies, no build step.

   DEMO FORM
   ---------
   This page is a frontend-only build. The form validates natively and then
   shows an honest message explaining that nothing was sent or stored.

   To connect a real backend later, set FORM_ENDPOINT below to a URL that
   accepts a POST request with a JSON body. Do not put secrets or API keys in
   this file — call your own server endpoint instead.
   ========================================================================== */

(function () {
  "use strict";

  var FORM_ENDPOINT = ""; // e.g. "https://your-server.example/api/demo-requests"

  var doc = document;
  var prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function $(selector, scope) {
    return (scope || doc).querySelector(selector);
  }

  function $$(selector, scope) {
    return Array.prototype.slice.call((scope || doc).querySelectorAll(selector));
  }

  /* ------------------------------------------------------------------------
     Staggered reveal timing
     ------------------------------------------------------------------------ */
  $$("[data-stagger]").forEach(function (group) {
    $$(".reveal", group).forEach(function (element, index) {
      element.style.setProperty("--reveal-delay", Math.min(index * 70, 420) + "ms");
    });
  });

  /* ------------------------------------------------------------------------
     Sticky header state
     ------------------------------------------------------------------------ */
  var header = $("[data-header]");
  var scrollQueued = false;

  function syncHeader() {
    if (header) {
      header.classList.toggle("is-scrolled", window.scrollY > 10);
    }
    scrollQueued = false;
  }

  if (header) {
    syncHeader();
    window.addEventListener(
      "scroll",
      function () {
        if (scrollQueued) return;
        scrollQueued = true;
        window.requestAnimationFrame(syncHeader);
      },
      { passive: true }
    );
  }

  /* ------------------------------------------------------------------------
     Mobile menu
     ------------------------------------------------------------------------ */
  var menuToggle = $("[data-menu-toggle]");
  var mobileNav = $("[data-mobile-nav]");
  var menuOpen = false;

  function setMenu(open, returnFocus) {
    if (!header || !menuToggle || !mobileNav) return;
    menuOpen = open;

    header.classList.toggle("menu-open", open);
    menuToggle.setAttribute("aria-expanded", String(open));
    menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    mobileNav.setAttribute("aria-hidden", String(!open));

    if (open) {
      mobileNav.removeAttribute("inert");
    } else {
      mobileNav.setAttribute("inert", "");
    }

    if (returnFocus) menuToggle.focus();
  }

  if (header && menuToggle && mobileNav) {
    menuToggle.addEventListener("click", function () {
      setMenu(!menuOpen);
    });

    $$("a", mobileNav).forEach(function (link) {
      link.addEventListener("click", function () {
        setMenu(false);
      });
    });

    doc.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && menuOpen) {
        setMenu(false, true);
      }
    });

    doc.addEventListener("click", function (event) {
      if (menuOpen && !header.contains(event.target)) {
        setMenu(false);
      }
    });

    var desktopQuery = window.matchMedia("(min-width: 881px)");
    function closeMenuOnDesktop(event) {
      if (event.matches && menuOpen) setMenu(false);
    }
    if (typeof desktopQuery.addEventListener === "function") {
      desktopQuery.addEventListener("change", closeMenuOnDesktop);
    } else if (typeof desktopQuery.addListener === "function") {
      desktopQuery.addListener(closeMenuOnDesktop);
    }
  }

  /* ------------------------------------------------------------------------
     Active section in the navigation
     ------------------------------------------------------------------------ */
  var navLinks = $$(".nav-links a[href^='#']");
  var heroSection = $("#top");
  var navSections = navLinks
    .map(function (link) {
      return $(link.getAttribute("href"));
    })
    .filter(Boolean);

  function setActiveNav(id) {
    navLinks.forEach(function (link) {
      var isActive = id !== "" && link.getAttribute("href") === "#" + id;
      link.classList.toggle("is-active", isActive);
      if (isActive) {
        link.setAttribute("aria-current", "location");
      } else {
        link.removeAttribute("aria-current");
      }
    });
  }

  if ("IntersectionObserver" in window && navSections.length) {
    var observedSections = navSections.slice();
    if (heroSection) observedSections.push(heroSection);

    var navObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          setActiveNav(entry.target === heroSection ? "" : entry.target.id);
        });
      },
      { rootMargin: "-42% 0px -52% 0px", threshold: 0 }
    );

    observedSections.forEach(function (section) {
      navObserver.observe(section);
    });
  }

  /* ------------------------------------------------------------------------
     Scroll reveals + progressive section rules
     ------------------------------------------------------------------------ */
  var revealElements = $$(".reveal");
  var ruleElements = $$(".rule-reveal");

  if ("IntersectionObserver" in window && !prefersReducedMotion.matches) {
    var revealObserver = new IntersectionObserver(
      function (entries, observer) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" }
    );

    revealElements.forEach(function (element) {
      revealObserver.observe(element);
    });
    ruleElements.forEach(function (element) {
      revealObserver.observe(element);
    });
  } else {
    revealElements.forEach(function (element) {
      element.classList.add("is-visible");
    });
    ruleElements.forEach(function (element) {
      element.classList.add("is-visible");
    });
  }

  // Signals that the reveal system is initialized. The small inline fallback
  // in index.html removes the hidden state if this script fails to load.
  doc.documentElement.setAttribute("data-reveal-ready", "");

  /* ------------------------------------------------------------------------
     Demo form
     ------------------------------------------------------------------------ */
  var form = $("[data-demo-form]");

  if (form) {
    var status = $("[data-form-status]", form);
    var submitButton = $("[data-submit]", form);
    var submitLabel = submitButton ? $(".btn-label", submitButton) : null;
    var defaultLabel = submitLabel ? submitLabel.textContent : "Request a Demo";
    var submitting = false;

    function setStatus(message, state) {
      if (!status) return;
      status.textContent = message;
      status.className = "form-status is-" + state;
      status.hidden = false;
    }

    function setSubmitting(active) {
      submitting = active;
      if (!submitButton) return;
      submitButton.disabled = active;
      submitButton.setAttribute("aria-busy", String(active));
      if (submitLabel) {
        submitLabel.textContent = active ? "Preparing" : defaultLabel;
      }
    }

    form.addEventListener(
      "invalid",
      function (event) {
        if (event.target && event.target.setAttribute) {
          event.target.setAttribute("aria-invalid", "true");
        }
      },
      true
    );

    form.addEventListener("input", function (event) {
      var field = event.target;
      if (!field || !field.matches) return;
      if (field.matches("input, textarea")) {
        field.removeAttribute("aria-invalid");
      }
      if (status && !status.hidden && status.classList.contains("is-error")) {
        status.hidden = true;
      }
    });

    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (submitting) return;

      if (!form.checkValidity()) {
        setStatus("Please complete the highlighted fields before continuing.", "error");
        form.reportValidity();
        return;
      }

      setSubmitting(true);
      setStatus("Preparing your request…", "pending");

      if (!FORM_ENDPOINT) {
        window.setTimeout(function () {
          setSubmitting(false);
          setStatus(
            "Nothing was sent. This is a frontend-only demo form, so your details are not transmitted or stored. Connect a form endpoint in script.js to enable real demo requests.",
            "info"
          );
        }, 450);
        return;
      }

      try {
        var response = await fetch(FORM_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.fromEntries(new FormData(form).entries())),
        });

        if (!response.ok) {
          throw new Error("Request failed with status " + response.status);
        }

        form.reset();
        setSubmitting(false);
        setStatus("Your demo request was sent. Thank you — we’ll be in touch.", "success");
      } catch (error) {
        setSubmitting(false);
        setStatus(
          "Your request could not be sent. Please check your connection and try again.",
          "error"
        );
      }
    });
  }

  /* ------------------------------------------------------------------------
     Legal placeholders
     ------------------------------------------------------------------------ */
  var legalDialog = $("#legal-dialog");
  var legalTitle = $("#legal-title");
  var legalBody = $("[data-legal-body]");

  var legalCopy = {
    privacy: {
      title: "Privacy Policy",
      body:
        "This is a placeholder for the Vidhyanth privacy policy. Replace it with reviewed policy text before launch. This preview page does not collect or store information from the demo form.",
    },
    terms: {
      title: "Terms of Service",
      body:
        "This is a placeholder for the Vidhyanth terms of service. Replace it with reviewed terms before launch. Product details shown on this page describe intended capabilities and may change.",
    },
  };

  function closeLegalDialog() {
    if (!legalDialog) return;
    if (typeof legalDialog.close === "function" && legalDialog.open) {
      legalDialog.close();
    } else {
      legalDialog.removeAttribute("open");
    }
  }

  $$("[data-legal]").forEach(function (link) {
    link.addEventListener("click", function (event) {
      event.preventDefault();
      var content = legalCopy[link.getAttribute("data-legal")];
      if (!legalDialog || !content) return;

      if (legalTitle) legalTitle.textContent = content.title;
      if (legalBody) legalBody.textContent = content.body;

      if (typeof legalDialog.showModal === "function") {
        if (!legalDialog.open) legalDialog.showModal();
      } else {
        legalDialog.setAttribute("open", "");
      }
    });
  });

  $$("[data-dialog-close]").forEach(function (button) {
    button.addEventListener("click", closeLegalDialog);
  });

  if (legalDialog) {
    legalDialog.addEventListener("click", function (event) {
      if (event.target === legalDialog) closeLegalDialog();
    });
  }

  /* ------------------------------------------------------------------------
     Footer year
     ------------------------------------------------------------------------ */
  $$("[data-year]").forEach(function (element) {
    element.textContent = String(new Date().getFullYear());
  });
})();
