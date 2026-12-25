const MasjidModel = require('../models/MasjidModel');
const TransactionModel = require('../models/TransactionModel');
const ProjectModel = require('../models/ProjectModel');
const WebSettingModel = require('../models/WebSettingModel');
const db = require('../../config/database');

class PublicController {
    // 1. Beranda Utama Publik Modern
    static async getHome(req, res) {
        try {
            const summary = await TransactionModel.getDashboardSummary();
            // Saldo di front-end hanya menghitung nilai rekening Bank (tanpa kas tunai)
            const frontSummary = {
                ...summary,
                totalSaldo: (summary.totalSaldoBank !== undefined) ? summary.totalSaldoBank : summary.totalSaldo
            };
            const projects = await ProjectModel.getActiveProjects();
            const dkmMembers = await MasjidModel.getDkmMembers();
            const banners = await WebSettingModel.getActiveBanners();
            const articles = await WebSettingModel.getPublishedArticles(3);
            const albums = await WebSettingModel.getHomeAlbums(4);
            const galleries = await WebSettingModel.getAllGalleries({ limit: 4 });
            const announcements = await WebSettingModel.getActiveAnnouncements();

            const [recentDonations] = await db.query(
                `SELECT t.*, c.name as category_name, ca.bank_name 
                 FROM transactions t
                 LEFT JOIN categories c ON t.category_id = c.id
                 LEFT JOIN cash_accounts ca ON t.account_id = ca.id
                 WHERE t.type = 'Penerimaan'
                 ORDER BY t.transaction_date DESC, t.id DESC 
                 LIMIT 6`
            );

            // Summary stats across ALL incoming donations & expenses (excluding Mutasi)
            const [donationSummaryRows] = await db.query(
                `SELECT 
                    COALESCE(SUM(CASE WHEN t.type = 'Penerimaan' THEN t.amount ELSE 0 END), 0) AS total_donations, 
                    COALESCE(SUM(CASE WHEN t.type = 'Pengeluaran' THEN t.amount ELSE 0 END), 0) AS total_expenses,
                    COUNT(CASE WHEN t.type = 'Penerimaan' THEN 1 END) AS total_count 
                 FROM transactions t
                 LEFT JOIN categories c ON t.category_id = c.id
                 WHERE (c.type IS NULL OR c.type != 'Mutasi') AND (c.account_code IS NULL OR c.account_code != '100')`
            );
            const donationSummary = donationSummaryRows[0] || { total_donations: 0, total_expenses: 0, total_count: 0 };

            res.render('public/index', {
                title: 'Beranda - SIMASJID Portal Publik',
                layout: 'layout_public',
                currentRoute: 'home',
                summary: frontSummary,
                donationSummary,
                projects,
                dkmMembers,
                banners,
                articles,
                albums,
                galleries,
                announcements,
                recentDonations
            });
        } catch (error) {
            console.error('Error PublicController getHome:', error);
            res.status(500).render('errors/500', { title: '500 Server Error', layout: false });
        }
    }

    // 2. Jadwal Sholat & Petugas Jumat
    static async getJadwalSholat(req, res) {
        try {
            res.render('public/jadwal_sholat', {
                title: 'Jadwal Sholat & Petugas Jumat - SIMASJID',
                layout: 'layout_public',
                currentRoute: 'jadwal'
            });
        } catch (error) {
            console.error('Error PublicController getJadwalSholat:', error);
            res.status(500).render('errors/500', { title: '500 Server Error', layout: false });
        }
    }

    // 3. Transparansi Keuangan Publik (Dengan Pagination & Filter)
    static async getTransparansi(req, res) {
        try {
            const page = Math.max(1, parseInt(req.query.page) || 1);
            const limit = 20;
            const offset = (page - 1) * limit;

            const search = (req.query.q || req.query.search || '').trim();
            const type = (req.query.type || '').trim();
            const categoryId = (req.query.category_id || '').trim();
            const startDate = (req.query.start_date || '').trim();
            const endDate = (req.query.end_date || '').trim();

            const [cashAccounts] = await db.query(
                `SELECT * FROM cash_accounts 
                 WHERE is_active = 1 
                   AND bank_name != 'Kas Tunai' 
                   AND LOWER(bank_name) NOT LIKE '%tunai%'
                   AND LOWER(name) NOT LIKE '%kas tunai%' 
                   AND LOWER(name) NOT LIKE '%operasional tunai%'
                 ORDER BY id ASC`
            );

            const [categories] = await db.query(
                `SELECT * FROM categories ORDER BY type ASC, name ASC`
            );

            let whereSql = ` WHERE 1=1`;
            const params = [];

            if (search) {
                whereSql += ` AND (t.description LIKE ? OR t.donor_name LIKE ? OR c.name LIKE ?)`;
                params.push(`%${search}%`, `%${search}%`, `%${search}%`);
            }

            if (type && ['Penerimaan', 'Pengeluaran', 'Mutasi'].includes(type)) {
                whereSql += ` AND t.type = ?`;
                params.push(type);
            }

            if (categoryId) {
                whereSql += ` AND t.category_id = ?`;
                params.push(categoryId);
            }

            if (startDate) {
                whereSql += ` AND DATE(t.transaction_date) >= ?`;
                params.push(startDate);
            }

            if (endDate) {
                whereSql += ` AND DATE(t.transaction_date) <= ?`;
                params.push(endDate);
            }

            const joinSql = `
                LEFT JOIN categories c ON t.category_id = c.id
                LEFT JOIN cash_accounts ca ON t.account_id = ca.id`;

            const [countRows] = await db.query(
                `SELECT COUNT(*) as total FROM transactions t ${joinSql} ${whereSql}`,
                params
            );
            const totalTransactionsCount = countRows[0]?.total || 0;
            const totalPages = Math.ceil(totalTransactionsCount / limit) || 1;

            const [summaryRows] = await db.query(
                `SELECT 
                    COALESCE(SUM(CASE WHEN t.type = 'Penerimaan' THEN t.amount ELSE 0 END), 0) AS total_income,
                    COALESCE(SUM(CASE WHEN t.type = 'Pengeluaran' THEN t.amount ELSE 0 END), 0) AS total_expense
                 FROM transactions t
                 ${joinSql}
                 ${whereSql}`,
                params
            );

            const [recentTransactions] = await db.query(
                `SELECT t.*, c.name as category_name, ca.name as account_name, ca.bank_name
                 FROM transactions t
                 ${joinSql}
                 ${whereSql}
                 ORDER BY t.transaction_date DESC, t.id DESC 
                 LIMIT ? OFFSET ?`,
                [...params, limit, offset]
            );

            res.render('public/transparansi', {
                title: 'Transparansi Keuangan Kas Masjid - SIMASJID',
                layout: 'layout_public',
                currentRoute: 'transparansi',
                cashAccounts,
                categories,
                recentTransactions,
                summary: summaryRows[0] || { total_income: 0, total_expense: 0 },
                search,
                selectedType: type,
                selectedCategory: categoryId,
                startDate,
                endDate,
                currentPage: page,
                totalPages,
                totalTransactionsCount
            });
        } catch (error) {
            console.error('Error PublicController getTransparansi:', error);
            res.status(500).render('errors/500', { title: '500 Server Error', layout: false });
        }
    }

    // 4. Proyek & Penggalangan Donasi (Dengan Search, Filter Kategori, Jenis Donasi & Kategori Donatur)
    static async getProyekDonasi(req, res) {
        try {
            const page = parseInt(req.query.page) || 1;
            const limit = 15;
            const offset = (page - 1) * limit;

            const search = (req.query.q || req.query.search || '').trim();
            const categoryId = req.query.category_id || '';
            const jenis = req.query.jenis || ''; // 'uang' or 'barang'
            const donorCategory = req.query.donor_category || ''; // Perorangan, OPD, dll

            const [cashAccounts] = await db.query(
                `SELECT * FROM cash_accounts WHERE is_active = 1 AND bank_name != 'Kas Tunai'`
            );
            const projects = await ProjectModel.getActiveProjects();

            // Fetch categories for filter dropdown
            const [categories] = await db.query(
                `SELECT * FROM categories WHERE type = 'Penerimaan' OR type IS NULL ORDER BY name ASC`
            );

            // Fetch distinct donor categories for filter dropdown
            const [donorCategories] = await db.query(
                `SELECT DISTINCT category FROM donors_mustahik WHERE type = 'Donatur' AND category IS NOT NULL AND category != '' ORDER BY category ASC`
            );

            // Build dynamic WHERE clause (with LEFT JOIN to donors_mustahik)
            let whereSql = ` WHERE t.type = 'Penerimaan'`;
            const params = [];

            if (search) {
                whereSql += ` AND (t.donor_name LIKE ? OR t.description LIKE ?)`;
                params.push(`%${search}%`, `%${search}%`);
            }

            if (categoryId) {
                whereSql += ` AND t.category_id = ?`;
                params.push(categoryId);
            }

            if (jenis === 'uang') {
                whereSql += ` AND (t.is_in_kind = 0 OR t.is_in_kind IS NULL) AND t.payment_mode != 'Donasi Barang'`;
            } else if (jenis === 'barang') {
                whereSql += ` AND (t.is_in_kind = 1 OR t.payment_mode = 'Donasi Barang')`;
            }

            if (donorCategory) {
                whereSql += ` AND dm.category = ?`;
                params.push(donorCategory);
            }

            // JOIN clause used for both count and data queries
            const joinSql = `
                LEFT JOIN categories c ON t.category_id = c.id
                LEFT JOIN cash_accounts ca ON t.account_id = ca.id
                LEFT JOIN donors_mustahik dm ON ((t.donor_id IS NOT NULL AND t.donor_id = dm.id) OR (t.donor_id IS NULL AND dm.name = t.donor_name AND dm.type = 'Donatur'))`;

            // Total count for pagination
            const [countRows] = await db.query(
                `SELECT COUNT(DISTINCT t.id) as total FROM transactions t ${joinSql} ${whereSql}`,
                params
            );
            const totalDonationsCount = countRows[0]?.total || 0;
            const totalPages = Math.ceil(totalDonationsCount / limit) || 1;

            // Fetch filtered paginated transactions
            const [recentDonations] = await db.query(
                `SELECT t.*, c.name as category_name, ca.bank_name, dm.category as donor_category_name
                 FROM transactions t
                 ${joinSql}
                 ${whereSql}
                 GROUP BY t.id
                 ORDER BY t.transaction_date DESC, t.id DESC 
                 LIMIT ? OFFSET ?`,
                [...params, limit, offset]
            );

            // Summary stats across ALL incoming donations
            const [donationSummary] = await db.query(
                `SELECT 
                    COALESCE(SUM(amount), 0) AS total_donations, 
                    COUNT(*) AS total_count 
                 FROM transactions 
                 WHERE type = 'Penerimaan'`
            );

            res.render('public/proyek_donasi', {
                title: 'Proyek & Penggalangan Donasi Masjid - SIMASJID',
                layout: 'layout_public',
                currentRoute: 'proyek',
                cashAccounts,
                projects,
                categories,
                donorCategories,
                recentDonations,
                donationSummary: donationSummary[0] || { total_donations: 0, total_count: 0 },
                search,
                selectedCategory: categoryId,
                selectedJenis: jenis,
                selectedDonorCategory: donorCategory,
                currentPage: page,
                totalPages,
                totalDonationsCount
            });
        } catch (error) {
            console.error('Error PublicController getProyekDonasi:', error);
            res.status(500).render('errors/500', { title: '500 Server Error', layout: false });
        }
    }

    // 5. Berita & Artikel List
    static async getBerita(req, res) {
        try {
            const articles = await WebSettingModel.getAllArticles({ limit: 20 });
            res.render('public/berita', {
                title: 'Berita & Artikel Dakwah - SIMASJID',
                layout: 'layout_public',
                currentRoute: 'berita',
                articles
            });
        } catch (error) {
            console.error('Error PublicController getBerita:', error);
            res.status(500).render('errors/500', { title: '500 Server Error', layout: false });
        }
    }

    // 6. Detail Berita / Artikel
    static async getBeritaDetail(req, res) {
        try {
            const { slug } = req.params;
            const article = await WebSettingModel.getArticleBySlug(slug);
            if (!article) {
                return res.status(404).render('errors/404', { title: 'Artikel Tidak Ditemukan', layout: false });
            }

            await WebSettingModel.incrementArticleViews(article.id);

            res.render('public/berita_detail', {
                title: article.title + ' - SIMASJID',
                layout: 'layout_public',
                currentRoute: 'berita',
                article
            });
        } catch (error) {
            console.error('Error PublicController getBeritaDetail:', error);
            res.status(500).render('errors/500', { title: '500 Server Error', layout: false });
        }
    }

    // 7. Galeri Foto (Berbasis Album)
    static async getGaleri(req, res) {
        try {
            const albums = await WebSettingModel.getAllAlbums({ onlyPublished: true, limit: 60 });
            const categoryCounts = await WebSettingModel.getAlbumCategoryCounts();
            const galleries = await WebSettingModel.getAllGalleries({ limit: 40 }); // fallback

            res.render('public/galeri', {
                title: 'Galeri Dokumentasi Foto - SIMASJID',
                layout: 'layout_public',
                currentRoute: 'galeri',
                albums,
                categoryCounts,
                galleries
            });
        } catch (error) {
            console.error('Error PublicController getGaleri:', error);
            res.status(500).render('errors/500', { title: '500 Server Error', layout: false });
        }
    }

    // 7b. Detail Album Galeri
    static async getGaleriDetail(req, res) {
        try {
            const { slug } = req.params;
            const album = await WebSettingModel.getAlbumBySlug(slug);
            if (!album) {
                return res.status(404).render('errors/404', { title: 'Album Tidak Ditemukan', layout: false });
            }

            const otherAlbums = await WebSettingModel.getHomeAlbums(5);
            res.render('public/galeri_detail', {
                title: `${album.title} - Galeri Dokumentasi SIMASJID`,
                layout: 'layout_public',
                currentRoute: 'galeri',
                album,
                otherAlbums: otherAlbums.filter(a => a.id !== album.id).slice(0, 4)
            });
        } catch (error) {
            console.error('Error PublicController getGaleriDetail:', error);
            res.status(500).render('errors/500', { title: '500 Server Error', layout: false });
        }
    }

    // 8. Pengumuman List
    static async getPengumuman(req, res) {
        try {
            const announcements = await WebSettingModel.getActiveAnnouncements();
            res.render('public/pengumuman', {
                title: 'Pengumuman Masjid - SIMASJID',
                layout: 'layout_public',
                currentRoute: 'pengumuman',
                announcements
            });
        } catch (error) {
            console.error('Error PublicController getPengumuman:', error);
            res.status(500).render('errors/500', { title: '500 Server Error', layout: false });
        }
    }

    // 9. Display TV Masjid Fullscreen
    static async getDisplayTV(req, res) {
        try {
            const summary = await TransactionModel.getDashboardSummary();
            const frontSummary = {
                ...summary,
                totalSaldo: (summary.totalSaldoBank !== undefined) ? summary.totalSaldoBank : summary.totalSaldo
            };
            res.render('public/display_tv', {
                title: 'Display Digital TV - SIMASJID',
                layout: false,
                summary: frontSummary
            });
        } catch (error) {
            console.error('Error PublicController getDisplayTV:', error);
            res.status(500).render('errors/500', { title: '500 Server Error', layout: false });
        }
    }
}

module.exports = PublicController;
