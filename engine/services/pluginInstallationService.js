"use strict";

const db = require("@core/services/postgres");
const { PluginInstallationRepository } = require("../../packages/corex-gateway/src/plugin/PluginInstallationRepository");

let repository = null;
function getRepository() {
    if (!repository) repository = new PluginInstallationRepository({ pool: db.getPool() });
    return repository;
}

module.exports = {
    listInstalled: (...args) => getRepository().listInstalled(...args),
    getInstallation: (...args) => getRepository().getInstallation(...args),
    isInstalled: (...args) => getRepository().isInstalled(...args),
    isInstalledForAccount: (...args) => getRepository().isInstalledForAccount(...args),
    install: (...args) => getRepository().install(...args),
    uninstall: (...args) => getRepository().uninstall(...args)
};
