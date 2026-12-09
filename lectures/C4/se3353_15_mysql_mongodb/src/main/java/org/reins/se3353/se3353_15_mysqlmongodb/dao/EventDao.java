package org.reins.se3353.se3353_15_mysqlmongodb.dao;

import org.reins.se3353.se3353_15_mysqlmongodb.entity.Event;


public interface EventDao {
    Event findOne(Integer id);
}
