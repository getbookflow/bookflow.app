// BookFlow Premium : distribution des rendez-vous + messagerie.
// À charger en dernier dans index.html ET reserver.html.
(function () {
  const boss = !document.getElementById("myBookingsCard");
  const db = boss ? supabaseClient : sb;
  let box = null, channel = null, cid = null;

  function el(tag, text, cls) {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  const date = (d) => new Date(d).toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" });
  const minutes = (b) => Number((String(b.description || "").match(/\((\d+) min\)/) || [])[1] || 30);
  const overlap = (a, b) => {
    const s1 = +new Date(a.booking_date), s2 = +new Date(b.booking_date);
    return s1 < s2 + minutes(b) * 60000 && s2 < s1 + minutes(a) * 60000;
  };

  async function send(client, text) {
    const { error } = await db.from("messages").insert({
      company_id: cid, client_user_id: client, sender: boss ? "company" : "client", body: text
    });
    if (error) { alert("Message non envoyé : " + error.message); return false; }
    await load();
    return true;
  }

  function thread(messages, client) {
    const wrap = el("div");
    messages.filter((m) => m.client_user_id === client).slice(-20).forEach((m) => {
      wrap.append(el("p", (m.sender === "company" ? "Entreprise : " : "Client : ") + m.body));
    });
    const input = el("input");
    input.type = "text";
    input.maxLength = 1000;
    input.placeholder = "Votre message";
    input.setAttribute("aria-label", "Votre message");
    const button = el("button", "Envoyer le message", "btn ghost");
    button.type = "button";
    button.onclick = async () => {
      if (!input.value.trim()) return;
      button.disabled = true;
      await send(client, input.value.trim());
      button.disabled = false;
    };
    wrap.append(input, button);
    return wrap;
  }

  function staffThread(messages, employee) {
    const wrap = el("div");
    messages.filter((m) => m.employee_id === String(employee.id)).slice(-20).forEach((m) => {
      wrap.append(el("p", (m.sender === "boss" ? "Patron : " : employee.name + " : ") + m.body));
    });
    const input = el("input");
    input.type = "text";
    input.maxLength = 1000;
    input.placeholder = "Message à " + employee.name;
    input.setAttribute("aria-label", input.placeholder);
    const button = el("button", "Envoyer à l’employé", "btn ghost");
    button.type = "button";
    button.onclick = async () => {
      if (!input.value.trim()) return;
      const { error } = await db.from("staff_messages").insert({
        company_id: cid, employee_id: String(employee.id), sender: "boss", body: input.value.trim()
      });
      if (error) { alert("Message non envoyé : " + error.message); return; }
      input.value = "";
      await load();
    };
    wrap.append(input, button);
    return wrap;
  }

  async function load() {
    if (!box) return;
    // Ne pas effacer un message en cours d'écriture
    const typing = document.activeElement;
    if (box.contains(typing) && typing.value) return;

    const messages = await db.from("messages").select("*").eq("company_id", cid).order("created_at");
    if (messages.error) { box.textContent = "Erreur : " + messages.error.message; return; }

    if (!boss) {
      box.replaceChildren(el("h2", "Messages"), thread(messages.data, currentUser.id));
      return;
    }

    const [bk, em, cu] = await Promise.all(["bookings", "employees", "customers"].map(
      (t) => db.from(t).select("*").eq("company_id", cid)));
    const failed = bk.error || em.error || cu.error;
    if (failed) { box.textContent = "Erreur : " + failed.message; return; }

    const active = bk.data.filter((b) => b.status !== "cancelled" && new Date(b.booking_date) > new Date())
      .sort((a, b) => new Date(a.booking_date) - new Date(b.booking_date));
    box.replaceChildren(el("h2", "Distribution des rendez-vous"));
    const link = new URL("employe.html", window.location.href);
    link.search = link.hash = "";
    const copy = el("button", "Copier le lien pour mes employés", "btn ghost");
    copy.type = "button";
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(link.href);
        copy.textContent = "Lien copié";
      } catch (error) {
        prompt("Copiez ce lien :", link.href);
      }
    };
    box.append(el("p", "Espace employé : " + link.href, "sub"), copy);
    if (!active.length) box.append(el("p", "Aucun rendez-vous à venir.", "sub"));

    active.forEach((b) => {
      const card = el("div", "", "customer-card");
      const who = cu.data.find((c) => c.id === b.customer_id);
      card.append(el("h4", (who ? who.name : "Client") + ", " + date(b.booking_date)), el("p", b.description));

      const free = em.data.filter((e) => !active.some((o) =>
        o.id !== b.id && o.assigned_employee === String(e.id) && overlap(o, b)));
      const select = el("select");
      select.setAttribute("aria-label", "Employé chargé du rendez-vous");
      select.add(new Option("Non attribué", ""));
      free.forEach((e) => select.add(new Option(e.name, String(e.id))));
      select.value = b.assigned_employee || "";
      select.onchange = async () => {
        const { error } = await db.from("bookings")
          .update({ assigned_employee: select.value || null, employee_response: null }).eq("id", b.id);
        if (error) alert(error.message);
        select.blur();
        await load();
      };
      card.append(select);
      if (b.assigned_employee) {
        card.append(el("p", b.employee_response === "confirmed" ? "Confirmé par l’employé"
          : b.employee_response === "refused" ? "Refusé par l’employé : à réattribuer"
          : "En attente de la réponse de l’employé"));
      }

      if (b.client_user_id) {
        if (!free.length) {
          const busy = el("button", "Tous occupés : demander une autre date", "btn");
          busy.type = "button";
          busy.onclick = async () => {
            busy.disabled = true;
            await send(b.client_user_id, "Bonjour, toute notre équipe est déjà prise le " +
              date(b.booking_date) + ". Merci d’annuler ce rendez-vous et de choisir une autre date ou une autre heure.");
          };
          card.append(busy);
        }
        const details = el("details");
        details.append(el("summary", "Messages avec ce client"), thread(messages.data, b.client_user_id));
        card.append(details);
      }
      box.append(card);
    });

    const staff = await db.from("staff_messages").select("*").eq("company_id", cid).order("created_at");
    if (staff.error) { box.append(el("p", "Erreur : " + staff.error.message)); return; }
    box.append(el("h3", "Messages avec l’équipe"));
    if (!em.data.length) box.append(el("p", "Ajoutez d’abord un employé avec son e-mail.", "sub"));
    em.data.forEach((employee) => {
      const details = el("details");
      details.append(el("summary", employee.name), staffThread(staff.data, employee));
      box.append(details);
    });
  }

  function stop() {
    if (channel) db.removeChannel(channel);
    if (box) box.remove();
    channel = box = null;
  }

  async function start() {
    stop();
    try {
      cid = boss ? (await ensureCompany()).id : companyId;
      box = el("section", "", "card");
      if (boss) document.getElementById("bookingsSection").before(box);
      else document.getElementById("myBookingsCard").after(box);

      const { data, error } = await db.rpc("is_premium", { cid: cid });
      if (error) throw error;
      if (!data) {
        if (boss) box.textContent = "Distribution des rendez-vous : réservée au forfait Premium actif.";
        else box.remove();
        return;
      }

      channel = db.channel("pro-" + cid)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, load);
      if (boss) channel.on("postgres_changes",
        { event: "*", schema: "public", table: "bookings", filter: "company_id=eq." + cid }, load);
      if (boss) channel.on("postgres_changes",
        { event: "INSERT", schema: "public", table: "staff_messages" }, load);
      channel.subscribe();
      await load();
    } catch (error) {
      console.error("Premium :", error);
      if (boss && box) box.textContent = "Erreur Premium : " + error.message;
    }
  }

  document.addEventListener("bookflow:ready", start);
  document.addEventListener("bookflow:logout", stop);
})();
 
